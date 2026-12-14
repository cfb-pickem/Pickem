package main

// Port of server/test_brain_proxy.py (same cases), plus the JSON / markup details the byte-for-byte promise rests on.
// BRAINPROXY_PYCASES=<file.jsonl> also runs the Python-generated differential cases (difftest/pycases.py).

import (
	"bufio"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const RAW = `<function name="get_standings"><param name="topic">season</param></function>`

func tools() any {
	v, _ := pyLoads(`[{"type": "function", "function": {"name": "get_standings", "parameters": {"type": "object"}}}]`)
	return v
}

func outMsg(content string, calls any) *Obj {
	m := O("role", "assistant", "content", content)
	if calls != nil {
		m.Set("tool_calls", calls)
	}
	return O("message", m)
}

func js(t *testing.T, v any) string {
	t.Helper()
	s, err := pyDumps(v, dumpsHTTP)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestThinkingAlwaysOff(t *testing.T) {
	for _, think := range []any{true, false, "high", nil} {
		req := O("model", "minicpm5", "messages", []any{O("role", "user", "content", "hi")}, "think", think)
		body := toUpstream(req)
		if got := js(t, body.Get("chat_template_kwargs")); got != `{"enable_thinking":false}` {
			t.Fatalf("think=%v: %s", think, got)
		}
		if body.Keys()[3] != "chat_template_kwargs" {
			t.Fatalf("key order %v", body.Keys())
		}
	}
}

func TestMarkupWithToolsIsParsed(t *testing.T) {
	o := outMsg(RAW, nil)
	if a := fixMarkup(o, O("tools", tools())); a != "parsed" {
		t.Fatal(a)
	}
	msg := o.Get("message").(*Obj)
	if msg.Get("content") != "" {
		t.Fatal("content not cleared")
	}
	if got := js(t, msg.Get("tool_calls")); got != `[{"function":{"name":"get_standings","arguments":{"topic":"season"}}}]` {
		t.Fatal(got)
	}
}

func TestMarkupWithoutToolsRetriesOnce(t *testing.T) {
	body := O("messages", []any{O("role", "user", "content", "who leads?")})
	if a := fixMarkup(outMsg(RAW, nil), body); a != "retry" {
		t.Fatal(a)
	}
	rb := retryBody(body)
	msgs := rb.Get("messages").([]any)
	if js(t, msgs[len(msgs)-1]) != js(t, O("role", "user", "content", NUDGE)) || len(body.Get("messages").([]any)) != 1 {
		t.Fatal("retry body")
	}
	if a := fixMarkup(outMsg("Chuck P leads.", nil), body); a != "" {
		t.Fatal(a)
	}
}

func TestCleanJSONAndRealCallsUntouched(t *testing.T) {
	if a := fixMarkup(outMsg(RAW, nil), O("response_format", O("type", "json_object"))); a != "kept" {
		t.Fatal(a)
	}
	real := outMsg("", []any{O("function", O("name", "get_standings", "arguments", NewObj()))})
	if a := fixMarkup(real, O("tools", tools())); a != "" {
		t.Fatal(a)
	}
	if a := fixMarkup(outMsg("The function of a bye week is rest.", nil), O("tools", tools())); a != "" {
		t.Fatal(a)
	}
}

func TestRawcallEdges(t *testing.T) {
	for s, want := range map[string]bool{
		RAW: true, "<tool_call>x": true, "</param>": true, "< function >": true, "<parameter name=a>": true,
		"<parameters>": false, "<functional>": false, "<function": false, "a < b > c": false, "<FUNCTİON x>": true,
		"<functıon>": true, "<functioné>": false, "plain": false,
	} {
		if hasRaw(s) != want {
			t.Errorf("hasRaw(%q) = %v", s, !want)
		}
	}
	cases := map[string]string{
		`<function name=a><param name=x> 1 </param><param name='y'>2<param name="z">3</function>`: `[{"function":{"name":"a","arguments":{"x":"1","y":"2","z":"3"}}}]`,
		"<FUNCTION NAME = \"b.c-d\" ><PARAMETER name=q>v\n": `[{"function":{"name":"b.c-d","arguments":{"q":"v"}}}]`,
		"<function name=a></function><function name=b><param name=k>1</param><param name=k>2</param></function>": `[{"function":{"name":"a","arguments":{}}},{"function":{"name":"b","arguments":{"k":"2"}}}]`,
		`<function name="x"y>`: `[]`,
	}
	for s, want := range cases {
		got := parseRaw(s)
		if got == nil {
			got = []any{}
		}
		if js(t, got) != want {
			t.Errorf("parse(%q) = %s, want %s", s, js(t, got), want)
		}
	}
}

func TestPyJSON(t *testing.T) {
	for in, want := range map[string]string{
		`{"a": 1, "b": [1.0, 1e5, 1E-7, -0, -0.0, 12345678901234567890, 1.5e300], "a": 2}`: `{"a":2,"b":[1.0,100000.0,1e-07,0,-0.0,12345678901234567890,1.5e+300]}`,
		`"\u00e9\ud83c\udfc8 \u2028 <>&\u007f"`:                                              "\"\u00e9\U0001F3C8 \u2028 <>&\x7f\"",
		`[0.1, 1e16, 1e15, 0.0001, 0.00001, 123.456]`:                                         `[0.1,1e+16,1000000000000000.0,0.0001,1e-05,123.456]`,
	} {
		v, err := pyLoads(in)
		if err != nil {
			t.Fatal(in, err)
		}
		if got := js(t, v); got != want {
			t.Errorf("%s -> %s, want %s", in, got, want)
		}
	}
	v, _ := pyLoads(`{"x": "\u00e9\ud83c\udfc8\u007f\n", "n": NaN}`)
	if got := mustDumps(v, dumpsPy); got != `{"x": "\u00e9\ud83c\udfc8\u007f\n", "n": NaN}` {
		t.Error(got)
	}
	if _, err := pyDumps(v, dumpsHTTP); err == nil {
		t.Error("NaN must not encode for HTTP")
	}
	lone, _ := pyLoads(`"\ud800"`)
	if _, err := pyDumps(lone, dumpsHTTP); err == nil {
		t.Error("lone surrogate must not encode as utf-8")
	}
	if got := mustDumps(lone, dumpsPy); got != `"\ud800"` {
		t.Error(got)
	}
	for _, bad := range []string{"", "{", "[1,]", `{"a" 1}`, "01", "1.", "tru", "\"\x01\"", `"\x"`, "1 2", "\ufeff1"} {
		if _, err := pyLoads(bad); err == nil {
			t.Errorf("%q should not parse", bad)
		}
	}
	if pyRound2(1.005) != 1.0 || pyRound2(2.675) != 2.67 || pyRound2(0.125) != 0.12 || pyRound2(0.375) != 0.38 {
		t.Error("round")
	}
	if floatToInt(1e30) != "1000000000000000019884624838656" || floatToInt(-1.9) != "-1" || floatToInt(-0.5) != "0" {
		t.Error("int()")
	}
	if pyFloatRepr(math.MaxFloat64) != "1.7976931348623157e+308" || pyFloatRepr(5e-324) != "5e-324" {
		t.Error("repr")
	}
}

func TestToOpenAIToolTurns(t *testing.T) {
	req, _ := pyLoads(`{"model": "minicpm5", "think": true, "options": {"num_ctx": 16384, "temperature": 0.25,
	  "top_p": 0.95, "top_k": 64, "num_predict": 700.9}, "tools": [{"type": "function"}], "format": "json",
	  "messages": [{"role": "system", "content": "s"},
	   {"role": "assistant", "content": null, "thinking": "hm", "tool_calls": [
	     {"function": {"name": "a", "arguments": {"x": "é", "n": 1}}}, {"id": "keep", "function": {"name": "b", "arguments": "{}"}}]},
	   {"role": "tool", "tool_name": "b", "content": "B"}, {"role": "tool", "name": "zz", "content": "A"},
	   {"role": "tool", "content": "orphan"}, {"content": "no role"}]}`)
	got := js(t, toUpstream(req.(*Obj)))
	want := `{"model":"minicpm5","messages":[{"role":"system","content":"s"},{"role":"assistant","content":"","tool_calls":[{"id":"call_0","type":"function","function":{"name":"a","arguments":"{\"x\": \"\\u00e9\", \"n\": 1}"}},{"id":"keep","type":"function","function":{"name":"b","arguments":"{}"}}],"reasoning_content":"hm"},{"role":"tool","tool_call_id":"keep","content":"B"},{"role":"tool","tool_call_id":"call_0","content":"A"},{"role":"tool","tool_call_id":"call_x2","content":"orphan"},{"role":null,"content":"no role"}],"stream":false,"chat_template_kwargs":{"enable_thinking":false},"temperature":0.25,"top_p":0.95,"top_k":64,"max_tokens":700,"tools":[{"type":"function"}],"response_format":{"type":"json_object"}}`
	if got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
}

func TestToOllama(t *testing.T) {
	j, _ := pyLoads(`{"choices": [{"finish_reason": "tool_calls", "message": {"role": "assistant", "content": null,
	  "reasoning_content": "r", "tool_calls": [{"function": {"name": "f", "arguments": "{\"a\": 1}"}},
	  {"function": {"name": "g", "arguments": "{bad"}}, {"function": {"arguments": null}}]}}],
	  "usage": {"prompt_tokens": 10, "completion_tokens": 2}, "timings": {"prompt_ms": 12.5, "predicted_ms": 3}}`)
	got := js(t, toOllama(j, "m", 1.5))
	want := `{"model":"m","message":{"role":"assistant","content":"","thinking":"r","tool_calls":[{"function":{"name":"f","arguments":{"a":1}}},{"function":{"name":"g","arguments":"{bad"}},{"function":{"name":"","arguments":{}}}]},"done":true,"done_reason":"tool_calls","prompt_eval_count":10,"eval_count":2,"prompt_eval_duration":12500000,"eval_duration":3000000,"total_duration":1500000000}`
	if got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
	e, _ := pyLoads(`{}`)
	if got := js(t, toOllama(e, nil, 0)); got != `{"model":null,"message":{"role":"assistant","content":""},"done":true,"done_reason":"stop","prompt_eval_count":null,"eval_count":null,"prompt_eval_duration":0,"eval_duration":0,"total_duration":0}` {
		t.Fatal(got)
	}
}

// TestServer: the routes against a fake llama-server, incl. the markup retry and the 502 / 503 paths.
func TestServer(t *testing.T) {
	var upBodies []string
	reply := `{"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"<function name=\"x\"></function>"}}],"usage":{"prompt_tokens":5,"completion_tokens":1},"timings":{"cache_n":4,"prompt_ms":1.0,"predicted_ms":2.0}}`
	clean := `{"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"OK."}}],"usage":{"prompt_tokens":6,"completion_tokens":1},"timings":{"cache_n":5}}`
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			w.Write([]byte(`{"status":"ok"}`))
			return
		}
		b, _ := io.ReadAll(r.Body)
		upBodies = append(upBodies, string(b))
		if strings.Contains(string(b), "plain text only") {
			w.Write([]byte(clean))
			return
		}
		if strings.Contains(string(b), "boom") {
			w.WriteHeader(500)
			w.Write([]byte(`{"error":{"code":500,"message":"Compute error.","type":"server_error"}}`))
			return
		}
		w.Write([]byte(reply))
	}))
	defer up.Close()
	logf := filepath.Join(t.TempDir(), "log.jsonl")
	p := &proxy{up: up.URL, model: "minicpm5", logPath: logf, client: up.Client(), healthCli: up.Client()}
	srv := httptest.NewServer(p)
	defer srv.Close()
	post := func(path, body string) (int, string) {
		r, err := http.Post(srv.URL+path, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(r.Body)
		r.Body.Close()
		return r.StatusCode, string(b)
	}
	st, b := post("/api/chat", `{"model":"minicpm5","stream":true,"messages":[{"role":"user","content":"hi"}]}`)
	if st != 200 || !strings.HasPrefix(b, `{"model": "minicpm5", "message": {"role": "assistant", "content": "OK."}, "done": false}`+"\n") {
		t.Fatal(st, b)
	}
	if len(upBodies) != 2 || !strings.HasSuffix(upBodies[1], `{"role":"user","content":"`+NUDGE+`"}],"stream":false,"chat_template_kwargs":{"enable_thinking":false}}`) {
		t.Fatal(upBodies)
	}
	st, b = post("/api/chat", `{"messages":[{"role":"user","content":"boom"}]}`)
	if st != 500 || b != `{"error":"{\"error\":{\"code\":500,\"message\":\"Compute error.\",\"type\":\"server_error\"}}"}` {
		t.Fatal(st, b)
	}
	if st, b = post("/api/chat", `{"messages": 5}`); st != 500 || b != "Internal Server Error" {
		t.Fatal(st, b)
	}
	f, _ := os.Open(logf)
	sc := bufio.NewScanner(f)
	var rows []map[string]any
	for sc.Scan() {
		var m map[string]any
		json.Unmarshal(sc.Bytes(), &m)
		rows = append(rows, m)
	}
	f.Close()
	if len(rows) != 2 || rows[0]["markup"] != "retry-clean" || rows[0]["cached"] != 5.0 || rows[1]["err"] == nil {
		t.Fatal(rows)
	}
	r, _ := http.Get(srv.URL + "/api/tags")
	b2, _ := io.ReadAll(r.Body)
	if r.StatusCode != 200 || string(b2) != `{"models":[{"name":"minicpm5","model":"minicpm5"}]}` {
		t.Fatal(r.StatusCode, string(b2))
	}
	up.Close()
	r, _ = http.Get(srv.URL + "/health")
	b2, _ = io.ReadAll(r.Body)
	if r.StatusCode != 503 || string(b2) != `{"ok":false,"upstream":"`+up.URL+`"}` {
		t.Fatal(r.StatusCode, string(b2))
	}
	if st, b = post("/api/chat", `{"messages":[]}`); st != 502 || !strings.HasPrefix(b, `{"error":"`) {
		t.Fatal(st, b)
	}
}

// TestPyCases replays difftest/pycases.py output: the same inputs through the Python and the Go functions.
func TestPyCases(t *testing.T) {
	path := os.Getenv("BRAINPROXY_PYCASES")
	if path == "" {
		t.Skip("BRAINPROXY_PYCASES not set")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<26)
	n, fails := 0, 0
	for sc.Scan() {
		var c struct {
			Op, In, Body, Want string
			Exc               bool
		}
		if err := json.Unmarshal(sc.Bytes(), &c); err != nil {
			t.Fatal(err)
		}
		got, exc := runOp(c.Op, c.In, c.Body)
		n++
		if exc != c.Exc || (!exc && got != c.Want) {
			fails++
			if fails <= 15 {
				t.Errorf("%s %s\n  py: exc=%v %q\n  go: exc=%v %q", c.Op, c.In, c.Exc, c.Want, exc, got)
			}
		}
	}
	t.Logf("%d cases, %d differ", n, fails)
	if fails > 0 {
		t.Fail()
	}
}

func runOp(op, in, body string) (got string, exc bool) {
	defer func() {
		if e := recover(); e != nil {
			if _, ok := e.(pyErr); !ok {
				panic(e)
			}
			got, exc = "", true
		}
	}()
	load := func(s string) any {
		v, err := pyLoads(s)
		if err != nil {
			raise("JSONDecodeError")
		}
		return v
	}
	switch op {
	case "has_raw":
		return mustDumps(hasRaw(load(in).(string)), dumpsPy), false
	case "parse":
		calls := parseRaw(load(in).(string))
		if calls == nil {
			calls = []any{}
		}
		return mustDumps(calls, dumpsPy), false
	case "dumps_py":
		return mustDumps(load(in), dumpsPy), false
	case "dumps_http":
		return mustDumps(load(in), dumpsHTTP), false
	case "round2":
		f, _ := pyLoads(in)
		return pyFloatRepr(pyRound2(f.(float64))), false
	case "upstream":
		req := dict(load(in))
		b := toUpstream(req)
		row := O("stream", truthy(req.Get("stream")), "fmt", truthy(req.Get("format")),
			"n_msgs", pyLen(b.Get("messages")), "n_tools", pyLen(or(b.Get("tools"), []any{})))
		return mustDumps(b, dumpsHTTP) + "\n" + mustDumps(row, dumpsPy) + "\n" + mustDumps(retryBody(b), dumpsHTTP), false
	case "downstream":
		out := toOllama(load(in), "minicpm5", 1.25)
		act := fixMarkup(out, dict(load(body)))
		return act + "\n" + mustDumps(out, dumpsPy), false
	}
	panic("op " + op)
}
