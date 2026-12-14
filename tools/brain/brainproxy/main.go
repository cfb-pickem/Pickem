// Picky's brain proxy, Go port of server/brain_proxy.py (cut over 2026-12-13). Speaks Ollama to Picky,
// llama-server (OpenAI API) to MiniCPM5. Same CLI, routes, status codes, bodies (byte for byte), jsonl log.
//
//	brain-proxy [port] [upstream]     defaults 18141 http://127.0.0.1:18140
//
// env: PICKY_BRAIN_NAME (default minicpm5), PICKY_BRAIN_PROXY_LOG (default
// /Users/Agent/picky-live/server/logs/brain-proxy.jsonl, the path the Python wrote).
// Build, install, rollback: README.md next to this file.
package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
)

const defaultLog = "/Users/Agent/picky-live/server/logs/brain-proxy.jsonl"

type proxy struct {
	up        string
	model     string
	logPath   string
	logMu     sync.Mutex
	client    *http.Client
	healthCli *http.Client
}

func now() float64 { return float64(time.Now().UnixNano()) / 1e9 }

func (p *proxy) log(row *Obj) {
	line := mustDumps(row, dumpsPy) + "\n"
	p.logMu.Lock()
	defer p.logMu.Unlock()
	f, err := os.OpenFile(p.logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		raise("OSError: %v", err)
	}
	defer f.Close()
	if _, err := f.WriteString(line); err != nil {
		raise("OSError: %v", err)
	}
}

// ---------------------------------------------------------------- responses (Starlette's bytes)

func writeBody(w http.ResponseWriter, status int, ctype string, body []byte) {
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Content-Length", fmt.Sprint(len(body)))
	w.WriteHeader(status)
	w.Write(body)
}

// jsonResp is Starlette JSONResponse: an encoding error is a 500 like Python's ValueError.
func jsonResp(w http.ResponseWriter, status int, v any) {
	s := mustDumps(v, dumpsHTTP)
	writeBody(w, status, "application/json", []byte(s))
}

func textResp(w http.ResponseWriter, status int, s string) {
	writeBody(w, status, "text/plain; charset=utf-8", []byte(s))
}

// ---------------------------------------------------------------- upstream (httpx semantics)

// httpxRepr maps a Go transport error to the repr() httpx gave the Python proxy for the same failure.
func httpxRepr(err error) string {
	var ne net.Error
	switch {
	case errors.Is(err, syscall.ECONNREFUSED):
		return "ConnectError('All connection attempts failed')"
	case strings.Contains(err.Error(), "dial tcp") && errors.As(err, &ne) && ne.Timeout():
		return "ConnectTimeout('')"
	case errors.As(err, &ne) && ne.Timeout():
		return "ReadTimeout('')"
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF), errors.Is(err, syscall.ECONNRESET):
		return "RemoteProtocolError('Server disconnected without sending a response.')"
	case strings.Contains(err.Error(), "dial tcp"):
		return "ConnectError('All connection attempts failed')"
	}
	return fmt.Sprintf("TransportError(%s)", pyQuote(err.Error()))
}

// pyQuote is repr(str) for plain ASCII-ish text.
func pyQuote(s string) string {
	if strings.Contains(s, "'") && !strings.Contains(s, "\"") {
		return "\"" + s + "\""
	}
	return "'" + strings.ReplaceAll(strings.ReplaceAll(s, "\\", "\\\\"), "'", "\\'") + "'"
}

type httpErr struct{ repr string }

type callRes struct {
	ok     bool
	out    *Obj
	j      any
	status int
	text   string
	wall   float64
}

// decodeText is httpx Response.text for a utf-8 body: errors="replace", one U+FFFD per maximal invalid subpart
// (the way Python's utf-8 decoder does it).
func decodeText(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	var out []byte
	for i := 0; i < len(b); {
		r, sz := utf8.DecodeRune(b[i:])
		if r != utf8.RuneError || sz > 1 {
			out = append(out, b[i:i+sz]...)
			i += sz
			continue
		}
		c, n, lo, hi := b[i], 0, byte(0x80), byte(0xBF)
		switch {
		case c >= 0xC2 && c <= 0xDF:
			n = 1
		case c >= 0xE0 && c <= 0xEF:
			n = 2
			if c == 0xE0 {
				lo = 0xA0
			} else if c == 0xED {
				hi = 0x9F
			}
		case c >= 0xF0 && c <= 0xF4:
			n = 3
			if c == 0xF0 {
				lo = 0x90
			} else if c == 0xF4 {
				hi = 0x8F
			}
		}
		k := 1
		for k <= n && i+k < len(b) {
			if lo2, hi2 := byte(0x80), byte(0xBF); k == 1 {
				if b[i+k] < lo || b[i+k] > hi {
					break
				}
			} else if b[i+k] < lo2 || b[i+k] > hi2 {
				break
			}
			k++
		}
		out = append(out, "\uFFFD"...)
		i += k
	}
	return string(out)
}

func (p *proxy) call(body *Obj) (callRes, *httpErr) {
	t0 := now()
	payload := mustDumps(body, dumpsHTTP) // httpx json=: a NaN or lone surrogate raises before any request
	req, _ := http.NewRequest("POST", p.up+"/v1/chat/completions", bytes.NewReader([]byte(payload)))
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		return callRes{}, &httpErr{httpxRepr(err)}
	}
	raw, err := io.ReadAll(resp.Body)
	resp.Body.Close()
	if err != nil {
		return callRes{}, &httpErr{httpxRepr(err)}
	}
	if resp.StatusCode != 200 {
		return callRes{status: resp.StatusCode, text: decodeText(raw), wall: now() - t0}, nil
	}
	j, jerr := pyLoadsBytes(raw)
	if jerr != nil {
		raise("JSONDecodeError: upstream body is not JSON")
	}
	out := toOllama(j, body.Get("model"), now()-t0)
	return callRes{ok: true, out: out, j: j, status: 200, wall: now() - t0}, nil
}

func (p *proxy) upstreamOK() bool {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", p.up+"/health", nil)
	resp, err := p.healthCli.Do(req)
	if err != nil {
		return false
	}
	_, err = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	return err == nil && resp.StatusCode == 200
}

// ---------------------------------------------------------------- handlers

func readJSON(r *http.Request) any {
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		raise("ClientDisconnect")
	}
	v, err := pyLoadsBytes(raw)
	if err != nil {
		raise("JSONDecodeError")
	}
	return v
}

func (p *proxy) chat(w http.ResponseWriter, r *http.Request) {
	req := dict(readJSON(r))
	stream := truthy(req.Get("stream"))
	body := toUpstream(req)
	row := O("ts", pyRound2(now()), "stream", stream, "fmt", truthy(req.Get("format")),
		"n_msgs", pyLen(body.Get("messages")), "n_tools", pyLen(or(body.Get("tools"), []any{})))
	transportFail := func(e *httpErr) {
		row.Set("wall_s", pyRound2(now()-row.Get("ts").(float64)))
		row.Set("err", pySlice(e.repr, 300))
		p.log(row)
		jsonResp(w, 502, O("error", e.repr))
	}
	res, herr := p.call(body)
	if herr != nil {
		transportFail(herr)
		return
	}
	wall := res.wall
	if !res.ok {
		row.Set("wall_s", pyRound2(wall))
		row.Set("err", fmt.Sprintf("http %d: %s", res.status, pySlice(res.text, 300)))
		p.log(row)
		jsonResp(w, res.status, O("error", pySlice(res.text, 500)))
		return
	}
	out, j := res.out, res.j
	act := fixMarkup(out, body)
	if act == "retry" {
		res2, herr2 := p.call(retryBody(body))
		if herr2 != nil {
			transportFail(herr2)
			return
		}
		wall += res2.wall
		if res2.ok {
			out, j = res2.out, res2.j
			if fixMarkup(out, body) == "" {
				act = "retry-clean"
			} else {
				act = "retry-markup"
			}
		} else {
			act = fmt.Sprintf("retry-http-%d", res2.status)
		}
	}
	t := dict(or(dict(j).Get("timings"), NewObj()))
	msg := dict(out.Get("message"))
	calls := []any{}
	for _, c := range iter(or(msg.Get("tool_calls"), []any{})) {
		calls = append(calls, item(item(c, "function"), "name"))
	}
	var markup any
	if act != "" {
		markup = act
	}
	row.Set("wall_s", pyRound2(wall))
	row.Set("prompt_tokens", out.Get("prompt_eval_count"))
	row.Set("cached", t.Get("cache_n"))
	row.Set("gen_tokens", out.Get("eval_count"))
	row.Set("finish", out.Get("done_reason"))
	row.Set("calls", calls)
	row.Set("chars", pyLen(or(msg.Get("content"), "")))
	row.Set("think_chars", pyLen(or(msg.Get("thinking"), "")))
	row.Set("markup", markup)
	p.log(row)
	if !stream {
		jsonResp(w, 200, out)
		return
	}
	first := O("model", out.Get("model"), "message", O("role", "assistant", "content", msg.Get("content")), "done", false)
	last := out.Copy()
	last.Set("message", O("role", "assistant", "content", ""))
	b := mustDumps(first, dumpsPy) + "\n" + mustDumps(last, dumpsPy) + "\n"
	if !validUTF8NoSurrogate(b) {
		raise("UnicodeEncodeError")
	}
	writeBody(w, 200, "application/x-ndjson", []byte(b))
}

func validUTF8NoSurrogate(s string) bool {
	return !strings.Contains(s, "\xed\xa0") && !strings.Contains(s, "\xed\xb0")
}

func (p *proxy) generate(w http.ResponseWriter, r *http.Request) {
	req := dict(readJSON(r))
	jsonResp(w, 200, O("model", req.Get("model"), "response", "", "done", true, "prompt_eval_duration", 0,
		"load_duration", 0))
}

// urlPath is Starlette's request.url.path: urlsplit() of scheme://host + path (tab/CR/LF dropped, cut at ? or #,
// trailing C0 controls and spaces stripped).
func urlPath(path string) string {
	path = strings.Map(func(r rune) rune {
		if r == '\t' || r == '\r' || r == '\n' {
			return -1
		}
		return r
	}, path)
	if i := strings.IndexAny(path, "?#"); i >= 0 {
		path = path[:i]
	}
	return strings.TrimRight(path, "\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b\x0c\x0d\x0e\x0f"+
		"\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f ")
}

// pathIs: Starlette's compiled route regex "^<path>$" (Python $ also matches before one final "\n").
func pathIs(path, route string) bool { return path == route || path == route+"\n" }

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer func() {
		if e := recover(); e != nil {
			fmt.Fprintf(os.Stderr, "ERROR:    Exception in ASGI application (%s %s): %v\n", r.Method, r.URL.Path, e)
			textResp(w, 500, "Internal Server Error")
		}
	}()
	path, m := r.URL.Path, r.Method
	isGet := m == "GET" || m == "HEAD"
	other := func() {
		jsonResp(w, 404, O("error", fmt.Sprintf("brain proxy: %s not supported", urlPath(path))))
	}
	notAllowed := func(allow string) {
		w.Header().Set("Allow", allow)
		textResp(w, 405, "Method Not Allowed")
	}
	// Starlette: first route with a full match (path + method) wins; else the first path-only match answers 405
	for _, rt := range []struct {
		path string
		post bool
		h    func()
	}{
		{"/api/chat", true, func() { p.chat(w, r) }},
		{"/api/generate", true, func() { p.generate(w, r) }},
		{"/api/version", false, func() { jsonResp(w, 200, O("version", "picky-brain-proxy")) }},
		{"/api/tags", false, func() {
			if !p.upstreamOK() {
				jsonResp(w, 503, O("error", "llama-server down"))
				return
			}
			jsonResp(w, 200, O("models", []any{O("name", p.model, "model", p.model)}))
		}},
		{"/api/ps", false, func() { jsonResp(w, 200, O("models", []any{})) }},
		{"/health", false, func() {
			ok := p.upstreamOK()
			st := 200
			if !ok {
				st = 503
			}
			jsonResp(w, st, O("ok", ok, "upstream", p.up))
		}},
	} {
		if !pathIs(path, rt.path) {
			continue
		}
		if (rt.post && m == "POST") || (!rt.post && isGet) {
			rt.h()
			return
		}
		if isGet || m == "POST" { // the catch-all /{p:path} (GET, HEAD, POST) matches fully
			other()
			return
		}
		if rt.post {
			notAllowed("POST")
		} else {
			notAllowed("GET, HEAD")
		}
		return
	}
	// /{p:path}: "^/(?P<p>.*)$", '.' doesn't cross a newline
	body := strings.TrimSuffix(path, "\n")
	if !strings.HasPrefix(path, "/") || strings.Contains(body, "\n") {
		textResp(w, 404, "Not Found")
		return
	}
	if isGet || m == "POST" {
		other()
		return
	}
	notAllowed("GET, HEAD, POST")
}

func main() {
	port := "18141"
	up := "http://127.0.0.1:18140"
	if len(os.Args) > 1 {
		port = string(intFromStrSafe(os.Args[1]))
	}
	if len(os.Args) > 2 {
		up = os.Args[2]
	}
	up = strings.TrimRight(up, "/")
	model, ok := os.LookupEnv("PICKY_BRAIN_NAME")
	if !ok {
		model = "minicpm5"
	}
	logPath, ok := os.LookupEnv("PICKY_BRAIN_PROXY_LOG")
	if !ok {
		logPath = defaultLog
	}
	os.MkdirAll(filepath.Dir(logPath), 0o755)

	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	tr := &http.Transport{
		Proxy:                 nil,
		DialContext:           dialer.DialContext,
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   20,
		IdleConnTimeout:       4 * time.Second, // under httpx's 5 s keepalive_expiry and llama-server's 5 s
		ResponseHeaderTimeout: 900 * time.Second,
		DisableCompression:    true,
	}
	noRedirect := func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	p := &proxy{up: up, model: model, logPath: logPath,
		client:    &http.Client{Transport: tr, CheckRedirect: noRedirect},
		healthCli: &http.Client{Transport: tr, CheckRedirect: noRedirect, Timeout: time.Second}}
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		fmt.Fprintf(os.Stderr, "ERROR:    error while attempting to bind on address ('127.0.0.1', %s): %v\n", port, err)
		os.Exit(1)
	}
	srv := &http.Server{Handler: p, ReadHeaderTimeout: 60 * time.Second, IdleTimeout: 5 * time.Second,
		ErrorLog: nil}
	if err := srv.Serve(ln); err != nil {
		fmt.Fprintf(os.Stderr, "ERROR:    %v\n", err)
		os.Exit(1)
	}
}

func intFromStrSafe(s string) (n Int) {
	defer func() {
		if e := recover(); e != nil {
			fmt.Fprintf(os.Stderr, "ValueError: invalid literal for int() with base 10: %q\n", s)
			os.Exit(1)
		}
	}()
	return intFromStr(s)
}
