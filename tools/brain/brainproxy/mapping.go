package main

// The pure part of brain_proxy.py: to_upstream (eval/brain_ab/ollama_openai_proxy.to_openai + thinking off),
// to_ollama, fix_markup, retry_body. Written against Python semantics on purpose (truthiness of `x or y`,
// dict.get vs dict.get(k, default), what raises): a Python exception there was a plain 500 from Starlette, so
// here it is a panic(pyErr) that the handler turns into the same 500.

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

const NUDGE = "Write your reply in plain text only. No function calls, no tool calls, no markup."

var SAMPLING = []string{"temperature", "top_p", "top_k", "min_p", "seed", "repeat_penalty", "presence_penalty"}

// pyErr is a Python exception that wasn't caught: the request ends in Starlette's 500.
type pyErr struct{ msg string }

func (e pyErr) Error() string { return e.msg }

func raise(format string, a ...any) { panic(pyErr{fmt.Sprintf(format, a...)}) }

func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case Int:
		return x != "0"
	case int:
		return x != 0
	case float64:
		return x != 0 // NaN is truthy in Python too
	case string:
		return x != ""
	case []any:
		return len(x) > 0
	case *Obj:
		return x.Len() > 0
	}
	return true
}

// or is Python's `a or b`.
func or(a, b any) any {
	if truthy(a) {
		return a
	}
	return b
}

func typeName(v any) string {
	switch v.(type) {
	case nil:
		return "NoneType"
	case bool:
		return "bool"
	case Int, int:
		return "int"
	case float64:
		return "float"
	case string:
		return "str"
	case []any:
		return "list"
	case *Obj:
		return "dict"
	}
	return "object"
}

// dict: v must be a dict (anything else has no .get -> AttributeError).
func dict(v any) *Obj {
	if o, ok := v.(*Obj); ok {
		return o
	}
	raise("AttributeError: '%s' object has no attribute 'get'", typeName(v))
	return nil
}

// getd is d.get(k, default).
func getd(d *Obj, k string, def any) any {
	if d.Has(k) {
		return d.Get(k)
	}
	return def
}

// iter is `for x in v`: list items, dict keys, str chars; anything else is not iterable.
func iter(v any) []any {
	switch x := v.(type) {
	case []any:
		return x
	case *Obj:
		out := make([]any, 0, x.Len())
		for _, k := range x.Keys() {
			out = append(out, k)
		}
		return out
	case string:
		var out []any
		for i := 0; i < len(x); {
			_, sz := decodeRune(x, i)
			out = append(out, x[i:i+sz])
			i += sz
		}
		return out
	}
	raise("TypeError: '%s' object is not iterable", typeName(v))
	return nil
}

// index0 is v[0] for a truthy v.
func index0(v any) any {
	switch x := v.(type) {
	case []any:
		return x[0]
	case string:
		_, sz := decodeRune(x, 0)
		return x[:sz]
	case *Obj:
		raise("KeyError: 0")
	}
	raise("TypeError: '%s' object is not subscriptable", typeName(v))
	return nil
}

// pyLen is len(v).
func pyLen(v any) int {
	switch x := v.(type) {
	case string:
		return pyStrLen(x)
	case []any:
		return len(x)
	case *Obj:
		return x.Len()
	}
	raise("TypeError: object of type '%s' has no len()", typeName(v))
	return 0
}

// contains is `k in v` for a str k.
func contains(v any, k string) bool {
	switch x := v.(type) {
	case *Obj:
		return x.Has(k)
	case []any:
		for _, e := range x {
			if pyEqual(e, k) {
				return true
			}
		}
		return false
	case string:
		return strings.Contains(x, k)
	}
	raise("TypeError: argument of type '%s' is not iterable", typeName(v))
	return false
}

// item is v[k] for a str k.
func item(v any, k string) any {
	if o, ok := v.(*Obj); ok {
		return o.Get(k)
	}
	raise("TypeError: indices must be integers")
	return nil
}

// numeric value of a Python number (bool is an int); ok=false for non-numbers
func numVal(v any) (float64, bool) {
	switch x := v.(type) {
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case Int:
		f, err := strconv.ParseFloat(string(x), 64)
		if err != nil {
			raise("OverflowError: int too large to convert to float")
		}
		return f, true
	case int:
		return float64(x), true
	case float64:
		return x, true
	}
	return 0, false
}

// pyEqual is Python ==.
func pyEqual(a, b any) bool {
	switch x := a.(type) {
	case nil:
		return b == nil
	case string:
		y, ok := b.(string)
		return ok && x == y
	case bool, Int, int, float64:
		if xi, ok := intOf(a); ok {
			if yi, ok2 := intOf(b); ok2 {
				return xi == yi
			}
		}
		fa, ok1 := numValSafe(a)
		fb, ok2 := numValSafe(b)
		return ok1 && ok2 && fa == fb
	case []any:
		y, ok := b.([]any)
		if !ok || len(x) != len(y) {
			return false
		}
		for i := range x {
			if !pyEqual(x[i], y[i]) {
				return false
			}
		}
		return true
	case *Obj:
		y, ok := b.(*Obj)
		if !ok || x.Len() != y.Len() {
			return false
		}
		for _, k := range x.Keys() {
			if !y.Has(k) || !pyEqual(x.Get(k), y.Get(k)) {
				return false
			}
		}
		return true
	}
	return false
}

// intOf: exact integer text of an int/bool (not float)
func intOf(v any) (string, bool) {
	switch x := v.(type) {
	case bool:
		if x {
			return "1", true
		}
		return "0", true
	case Int:
		return string(x), true
	case int:
		return strconv.Itoa(x), true
	}
	return "", false
}

func numValSafe(v any) (f float64, ok bool) {
	defer func() {
		if recover() != nil {
			f, ok = math.Inf(1), true
		}
	}()
	return numVal(v)
}

// pyInt is int(v).
func pyInt(v any) Int {
	switch x := v.(type) {
	case Int:
		return x
	case int:
		return Int(strconv.Itoa(x))
	case bool:
		if x {
			return "1"
		}
		return "0"
	case float64:
		return floatToInt(x)
	case string:
		return intFromStr(x)
	}
	raise("TypeError: int() argument must be a string, a bytes-like object or a real number, not '%s'", typeName(v))
	return ""
}

// intFromStr is int(str) in base 10: surrounding whitespace, a sign, digits with single underscores between them.
func intFromStr(s string) Int {
	t := pyStrip(s)
	neg := false
	if t != "" && (t[0] == '+' || t[0] == '-') {
		neg = t[0] == '-'
		t = t[1:]
	}
	if t == "" || t[0] == '_' || t[len(t)-1] == '_' || strings.Contains(t, "__") {
		raise("ValueError: invalid literal for int() with base 10: %q", s)
	}
	digits := strings.ReplaceAll(t, "_", "")
	for i := 0; i < len(digits); i++ {
		if !isDigit(digits[i]) {
			raise("ValueError: invalid literal for int() with base 10: %q", s)
		}
	}
	digits = strings.TrimLeft(digits, "0")
	if digits == "" {
		return "0"
	}
	if neg {
		return Int("-" + digits)
	}
	return Int(digits)
}

// mulFloat is v * f for a float f (int/bool/float v; anything else is a TypeError).
func mulFloat(v any, f float64) float64 {
	x, ok := numVal(v)
	if !ok {
		raise("TypeError: unsupported operand type(s) for *: '%s' and 'float'", typeName(v))
	}
	return x * f
}

// ---------------------------------------------------------------- the mapping

// toOpenAI is ollama_openai_proxy.to_openai.
func toOpenAI(req *Obj) *Obj {
	outMsgs := []any{}
	type pend struct{ id, name any }
	var pending []pend
	n := 0
	for _, mv := range iter(or(req.Get("messages"), []any{})) {
		m := dict(mv)
		role := m.Get("role")
		if pyEqual(role, "assistant") && truthy(m.Get("tool_calls")) {
			tcs := []any{}
			for _, tcv := range iter(m.Get("tool_calls")) {
				tc := dict(tcv)
				fn := dict(or(tc.Get("function"), NewObj()))
				args := fn.Get("arguments")
				cid := or(tc.Get("id"), fmt.Sprintf("call_%d", n))
				n++
				var argOut any
				if s, ok := args.(string); ok {
					argOut = s
				} else {
					argOut = mustDumps(or(args, NewObj()), dumpsPy)
				}
				tcs = append(tcs, O("id", cid, "type", "function", "function",
					O("name", getd(fn, "name", ""), "arguments", argOut)))
				pending = append(pending, pend{cid, getd(fn, "name", "")})
			}
			am := O("role", "assistant", "content", or(m.Get("content"), ""), "tool_calls", tcs)
			if truthy(m.Get("thinking")) {
				am.Set("reasoning_content", m.Get("thinking"))
			}
			outMsgs = append(outMsgs, am)
		} else if pyEqual(role, "tool") {
			name := or(or(m.Get("tool_name"), m.Get("name")), "")
			hit := -1
			for i, p := range pending {
				if pyEqual(p.name, name) {
					hit = i
					break
				}
			}
			if hit < 0 && len(pending) > 0 {
				hit = 0
			}
			var tcid any
			if hit >= 0 {
				tcid = pending[hit].id
				pending = append(pending[:hit:hit], pending[hit+1:]...)
			} else {
				tcid = fmt.Sprintf("call_x%d", n)
			}
			outMsgs = append(outMsgs, O("role", "tool", "tool_call_id", tcid, "content", or(m.Get("content"), "")))
		} else {
			outMsgs = append(outMsgs, O("role", role, "content", or(m.Get("content"), "")))
		}
	}
	opts := or(req.Get("options"), NewObj())
	// think -> chat_template_kwargs; brain_proxy.to_upstream overwrites the value (same key position) right after
	body := O("model", or(req.Get("model"), "qwen4"), "messages", outMsgs, "stream", false,
		"chat_template_kwargs", O("enable_thinking", false))
	for _, k := range SAMPLING {
		if contains(opts, k) {
			body.Set(k, item(opts, k))
		}
	}
	if np := dict(opts).Get("num_predict"); truthy(np) {
		body.Set("max_tokens", pyInt(np))
	}
	if truthy(req.Get("tools")) {
		body.Set("tools", req.Get("tools"))
	}
	switch f := req.Get("format").(type) {
	case *Obj:
		body.Set("response_format", O("type", "json_schema", "json_schema", O("name", "out", "schema", f, "strict", true)))
	case string:
		if f == "json" {
			body.Set("response_format", O("type", "json_object"))
		}
	}
	return body
}

// toUpstream is brain_proxy.to_upstream: thinking is always off.
func toUpstream(req *Obj) *Obj {
	body := toOpenAI(req)
	body.Set("chat_template_kwargs", O("enable_thinking", false))
	return body
}

// toOllama is ollama_openai_proxy.to_ollama.
func toOllama(jv any, model any, wall float64) *Obj {
	j := dict(jv)
	ch := dict(index0(or(j.Get("choices"), []any{NewObj()})))
	m := dict(or(ch.Get("message"), NewObj()))
	tcs := []any{}
	for _, tcv := range iter(or(m.Get("tool_calls"), []any{})) {
		tc := dict(tcv)
		fn := dict(or(tc.Get("function"), NewObj()))
		a := fn.Get("arguments")
		if s, ok := a.(string); ok {
			if v, err := pyLoads(s); err == nil {
				a = v
			} // else: the raw string stays (picky_tools.validate turns it into a fix-the-JSON error)
		} else {
			a = or(a, NewObj())
		}
		tcs = append(tcs, O("function", O("name", getd(fn, "name", ""), "arguments", a)))
	}
	msg := O("role", "assistant", "content", or(m.Get("content"), ""))
	if truthy(m.Get("reasoning_content")) {
		msg.Set("thinking", m.Get("reasoning_content"))
	}
	if len(tcs) > 0 {
		msg.Set("tool_calls", tcs)
	}
	u := or(j.Get("usage"), NewObj())
	t := or(j.Get("timings"), NewObj())
	return O("model", model, "message", msg, "done", true, "done_reason", or(ch.Get("finish_reason"), "stop"),
		"prompt_eval_count", dict(u).Get("prompt_tokens"), "eval_count", dict(u).Get("completion_tokens"),
		"prompt_eval_duration", floatToInt(mulFloat(getd(dict(t), "prompt_ms", Int("0")), 1e6)),
		"eval_duration", floatToInt(mulFloat(getd(dict(t), "predicted_ms", Int("0")), 1e6)),
		"total_duration", floatToInt(wall*1e9))
}

// fixMarkup is brain_proxy.fix_markup: mutates out, returns "", "parsed", "retry" or "kept".
func fixMarkup(out *Obj, body *Obj) string {
	msg := dict(or(out.Get("message"), NewObj()))
	text := or(msg.Get("content"), "")
	s, isStr := text.(string)
	if truthy(msg.Get("tool_calls")) || !isStr || !hasRaw(s) {
		return ""
	}
	if truthy(body.Get("tools")) {
		if calls := parseRaw(s); len(calls) > 0 {
			msg.Set("tool_calls", calls)
			msg.Set("content", "")
			return "parsed"
		}
	}
	if truthy(body.Get("response_format")) {
		return "kept"
	}
	return "retry"
}

// retryBody is brain_proxy.retry_body.
func retryBody(body *Obj) *Obj {
	rb := body.Copy()
	msgs := append([]any{}, body.Get("messages").([]any)...)
	rb.Set("messages", append(msgs, O("role", "user", "content", NUDGE)))
	return rb
}
