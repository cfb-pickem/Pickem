package main

// Python-compatible JSON: the proxy must answer byte for byte what brain_proxy.py (json / Starlette / httpx) did,
// so values keep Python's model: dicts keep insertion order, ints stay exact (Int), floats print like float.__repr__,
// strings may carry lone surrogates (kept as WTF-8 bytes, the way a Python str holds them).
//
// Values: nil, bool, Int, float64, string, []any, *Obj.

import (
	"errors"
	"math"
	"math/big"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Int is a Python int in canonical decimal form ("-0" never appears).
type Int string

// Obj is a Python dict with str keys: insertion-ordered, re-setting a key keeps its position.
type Obj struct {
	keys []string
	vals []any
	idx  map[string]int
}

func NewObj() *Obj { return &Obj{idx: map[string]int{}} }

// O builds an Obj from alternating key, value pairs.
func O(kv ...any) *Obj {
	o := NewObj()
	for i := 0; i+1 < len(kv); i += 2 {
		o.Set(kv[i].(string), kv[i+1])
	}
	return o
}

func (o *Obj) Get(k string) any {
	if i, ok := o.idx[k]; ok {
		return o.vals[i]
	}
	return nil
}

func (o *Obj) Has(k string) bool { _, ok := o.idx[k]; return ok }

func (o *Obj) Set(k string, v any) {
	if i, ok := o.idx[k]; ok {
		o.vals[i] = v
		return
	}
	o.idx[k] = len(o.keys)
	o.keys = append(o.keys, k)
	o.vals = append(o.vals, v)
}

func (o *Obj) Len() int { return len(o.keys) }

func (o *Obj) Keys() []string { return o.keys }

// Copy is a shallow copy ({**d} / dict(d)).
func (o *Obj) Copy() *Obj {
	c := NewObj()
	for i, k := range o.keys {
		c.Set(k, o.vals[i])
	}
	return c
}

// ---------------------------------------------------------------- code points (WTF-8 aware)

// decodeRune decodes one code point; a WTF-8 surrogate (ED A0..BF xx) decodes to its surrogate value, size 3.
func decodeRune(s string, i int) (rune, int) {
	if i+2 < len(s) && s[i] == 0xED && s[i+1] >= 0xA0 && s[i+1] <= 0xBF && s[i+2] >= 0x80 && s[i+2] <= 0xBF {
		return rune(0xD000) | rune(s[i+1]&0x3F)<<6 | rune(s[i+2]&0x3F), 3
	}
	return utf8.DecodeRuneInString(s[i:])
}

func appendWTF8(b []byte, r rune) []byte {
	if r >= 0xD800 && r <= 0xDFFF {
		return append(b, 0xED, byte(0x80|(r>>6)&0x3F), byte(0x80|r&0x3F))
	}
	return utf8.AppendRune(b, r)
}

// pyStrLen is len(str): code points.
func pyStrLen(s string) int {
	n := 0
	for i := 0; i < len(s); {
		_, sz := decodeRune(s, i)
		i += sz
		n++
	}
	return n
}

// pySlice is s[:n] in code points.
func pySlice(s string, n int) string {
	i := 0
	for k := 0; k < n && i < len(s); k++ {
		_, sz := decodeRune(s, i)
		i += sz
	}
	return s[:i]
}

// validWTF8 reports whether b decodes as UTF-8 with 'surrogatepass' (what json.loads(bytes) does).
func validWTF8(b string) bool {
	for i := 0; i < len(b); {
		r, sz := decodeRune(b, i)
		if r == utf8.RuneError && sz == 1 {
			return false
		}
		i += sz
	}
	return true
}

// ---------------------------------------------------------------- loads

var errJSON = errors.New("json decode error")

type jparser struct {
	s string
	i int
}

// pyLoads is json.loads(str).
func pyLoads(s string) (any, error) {
	if strings.HasPrefix(s, "\xef\xbb\xbf") {
		return nil, errJSON // "Unexpected UTF-8 BOM (decode using utf-8-sig)"
	}
	p := &jparser{s: s}
	p.ws()
	v, err := p.value(0)
	if err != nil {
		return nil, err
	}
	p.ws()
	if p.i != len(p.s) {
		return nil, errJSON // Extra data
	}
	return v, nil
}

// pyLoadsBytes is json.loads(bytes) (Starlette request.json(), httpx Response.json()).
// UTF-16/32 bodies (Python detects and decodes them) are refused here; nothing in Picky sends them.
func pyLoadsBytes(b []byte) (any, error) {
	s := string(b)
	if len(b) >= 2 && ((b[0] == 0xFF && b[1] == 0xFE) || (b[0] == 0xFE && b[1] == 0xFF)) {
		return nil, errJSON
	}
	if len(b) >= 4 && (b[0] == 0 || b[1] == 0) {
		return nil, errJSON
	}
	s = strings.TrimPrefix(s, "\xef\xbb\xbf")
	if !validWTF8(s) {
		return nil, errJSON // UnicodeDecodeError
	}
	return pyLoads(s)
}

func (p *jparser) ws() {
	for p.i < len(p.s) {
		switch p.s[p.i] {
		case ' ', '\t', '\n', '\r':
			p.i++
		default:
			return
		}
	}
}

func (p *jparser) lit(w string) bool {
	if strings.HasPrefix(p.s[p.i:], w) {
		p.i += len(w)
		return true
	}
	return false
}

const maxDepth = 10000

func (p *jparser) value(depth int) (any, error) {
	if depth > maxDepth || p.i >= len(p.s) {
		return nil, errJSON
	}
	switch c := p.s[p.i]; {
	case c == '"':
		p.i++
		return p.str()
	case c == '{':
		p.i++
		return p.object(depth + 1)
	case c == '[':
		p.i++
		return p.array(depth + 1)
	case c == 'n' && p.lit("null"):
		return nil, nil
	case c == 't' && p.lit("true"):
		return true, nil
	case c == 'f' && p.lit("false"):
		return false, nil
	case c == 'N' && p.lit("NaN"):
		return math.NaN(), nil
	case c == 'I' && p.lit("Infinity"):
		return math.Inf(1), nil
	case c == '-' && p.lit("-Infinity"):
		return math.Inf(-1), nil
	}
	return p.number()
}

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

func (p *jparser) number() (any, error) {
	s, start, i := p.s, p.i, p.i
	if i < len(s) && s[i] == '-' {
		i++
	}
	if i >= len(s) {
		return nil, errJSON
	}
	if s[i] >= '1' && s[i] <= '9' {
		for i++; i < len(s) && isDigit(s[i]); i++ {
		}
	} else if s[i] == '0' {
		i++
	} else {
		return nil, errJSON
	}
	isFloat := false
	if i+1 < len(s) && s[i] == '.' && isDigit(s[i+1]) {
		isFloat = true
		for i += 2; i < len(s) && isDigit(s[i]); i++ {
		}
	}
	if i < len(s) && (s[i] == 'e' || s[i] == 'E') {
		e := i
		i++
		if i < len(s) && (s[i] == '-' || s[i] == '+') {
			i++
		}
		for i < len(s) && isDigit(s[i]) {
			i++
		}
		if isDigit(s[i-1]) {
			isFloat = true
		} else {
			i = e
		}
	}
	p.i = i
	num := s[start:i]
	if isFloat {
		f, err := strconv.ParseFloat(num, 64)
		if err != nil && !errors.Is(err, strconv.ErrRange) {
			return nil, errJSON
		}
		return f, nil
	}
	return canonInt(num), nil
}

func canonInt(num string) Int {
	if strings.TrimLeft(num, "-0") == "" {
		return "0"
	}
	return Int(num)
}

func hex4(s string) (rune, bool) {
	if len(s) < 4 {
		return 0, false
	}
	v, err := strconv.ParseUint(s[:4], 16, 32)
	if err != nil || strings.ContainsAny(s[:4], "+-_xX") {
		return 0, false
	}
	return rune(v), true
}

func (p *jparser) str() (string, error) {
	s := p.s
	var b []byte
	start := p.i
	for {
		if p.i >= len(s) {
			return "", errJSON // Unterminated string
		}
		c := s[p.i]
		if c == '"' {
			if b == nil {
				r := s[start:p.i]
				p.i++
				return r, nil
			}
			b = append(b, s[start:p.i]...)
			p.i++
			return string(b), nil
		}
		if c < 0x20 {
			return "", errJSON // Invalid control character
		}
		if c != '\\' {
			p.i++
			continue
		}
		b = append(b, s[start:p.i]...)
		p.i++
		if p.i >= len(s) {
			return "", errJSON
		}
		e := s[p.i]
		p.i++
		switch e {
		case '"', '\\', '/':
			b = append(b, e)
		case 'b':
			b = append(b, '\b')
		case 'f':
			b = append(b, '\f')
		case 'n':
			b = append(b, '\n')
		case 'r':
			b = append(b, '\r')
		case 't':
			b = append(b, '\t')
		case 'u':
			r, ok := hex4(s[p.i:])
			if !ok {
				return "", errJSON
			}
			p.i += 4
			if r >= 0xD800 && r <= 0xDBFF && strings.HasPrefix(s[p.i:], "\\u") {
				if r2, ok2 := hex4(s[p.i+2:]); ok2 && r2 >= 0xDC00 && r2 <= 0xDFFF {
					r = 0x10000 + (r-0xD800)<<10 + (r2 - 0xDC00)
					p.i += 6
				}
			}
			b = appendWTF8(b, r)
		default:
			return "", errJSON // Invalid \escape
		}
		start = p.i
	}
}

func (p *jparser) object(depth int) (any, error) {
	o := NewObj()
	p.ws()
	if p.i < len(p.s) && p.s[p.i] == '}' {
		p.i++
		return o, nil
	}
	for {
		if p.i >= len(p.s) || p.s[p.i] != '"' {
			return nil, errJSON
		}
		p.i++
		k, err := p.str()
		if err != nil {
			return nil, err
		}
		p.ws()
		if p.i >= len(p.s) || p.s[p.i] != ':' {
			return nil, errJSON
		}
		p.i++
		p.ws()
		v, err := p.value(depth)
		if err != nil {
			return nil, err
		}
		o.Set(k, v)
		p.ws()
		if p.i >= len(p.s) {
			return nil, errJSON
		}
		switch p.s[p.i] {
		case '}':
			p.i++
			return o, nil
		case ',':
			p.i++
			p.ws()
		default:
			return nil, errJSON
		}
	}
}

func (p *jparser) array(depth int) (any, error) {
	a := []any{}
	p.ws()
	if p.i < len(p.s) && p.s[p.i] == ']' {
		p.i++
		return a, nil
	}
	for {
		v, err := p.value(depth)
		if err != nil {
			return nil, err
		}
		a = append(a, v)
		p.ws()
		if p.i >= len(p.s) {
			return nil, errJSON
		}
		switch p.s[p.i] {
		case ']':
			p.i++
			return a, nil
		case ',':
			p.i++
			p.ws()
		default:
			return nil, errJSON
		}
	}
}

// ---------------------------------------------------------------- dumps

// encOpts picks the json.dumps flavour.
//
//	dumpsHTTP: Starlette JSONResponse and httpx json= (ensure_ascii=False, separators=(",", ":"), allow_nan=False)
//	dumpsPy:   plain json.dumps (ensure_ascii=True, separators=(", ", ": "), allow_nan=True): the jsonl log, the
//	           ndjson stream lines, tool-call arguments sent upstream
type encOpts struct {
	ascii, spaced, allowNaN bool
}

var (
	dumpsHTTP = encOpts{ascii: false, spaced: false, allowNaN: false}
	dumpsPy   = encOpts{ascii: true, spaced: true, allowNaN: true}
)

var errEncode = errors.New("json encode error")

func pyDumps(v any, o encOpts) (string, error) {
	var b []byte
	b, err := encodeValue(b, v, o)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func mustDumps(v any, o encOpts) string {
	s, err := pyDumps(v, o)
	if err != nil {
		raise("ValueError: %v", err)
	}
	return s
}

func encodeValue(b []byte, v any, o encOpts) ([]byte, error) {
	var err error
	switch x := v.(type) {
	case nil:
		return append(b, "null"...), nil
	case bool:
		if x {
			return append(b, "true"...), nil
		}
		return append(b, "false"...), nil
	case Int:
		return append(b, x...), nil
	case int:
		return strconv.AppendInt(b, int64(x), 10), nil
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			if !o.allowNaN {
				return nil, errEncode // ValueError: Out of range float values are not JSON compliant
			}
			switch {
			case math.IsNaN(x):
				return append(b, "NaN"...), nil
			case x > 0:
				return append(b, "Infinity"...), nil
			default:
				return append(b, "-Infinity"...), nil
			}
		}
		return append(b, pyFloatRepr(x)...), nil
	case string:
		return encodeString(b, x, o)
	case []any:
		b = append(b, '[')
		for i, e := range x {
			if i > 0 {
				if o.spaced {
					b = append(b, ", "...)
				} else {
					b = append(b, ',')
				}
			}
			if b, err = encodeValue(b, e, o); err != nil {
				return nil, err
			}
		}
		return append(b, ']'), nil
	case *Obj:
		b = append(b, '{')
		for i, k := range x.keys {
			if i > 0 {
				if o.spaced {
					b = append(b, ", "...)
				} else {
					b = append(b, ',')
				}
			}
			if b, err = encodeString(b, k, o); err != nil {
				return nil, err
			}
			if o.spaced {
				b = append(b, ": "...)
			} else {
				b = append(b, ':')
			}
			if b, err = encodeValue(b, x.vals[i], o); err != nil {
				return nil, err
			}
		}
		return append(b, '}'), nil
	}
	return nil, errEncode
}

const hexdig = "0123456789abcdef"

func appendU(b []byte, r rune) []byte {
	return append(b, '\\', 'u', hexdig[r>>12&0xF], hexdig[r>>8&0xF], hexdig[r>>4&0xF], hexdig[r&0xF])
}

func encodeString(b []byte, s string, o encOpts) ([]byte, error) {
	b = append(b, '"')
	for i := 0; i < len(s); {
		r, sz := decodeRune(s, i)
		if r == utf8.RuneError && sz == 1 {
			return nil, errEncode // never produced by the parser
		}
		switch {
		case r == '"':
			b = append(b, '\\', '"')
		case r == '\\':
			b = append(b, '\\', '\\')
		case r == '\n':
			b = append(b, '\\', 'n')
		case r == '\r':
			b = append(b, '\\', 'r')
		case r == '\t':
			b = append(b, '\\', 't')
		case r == '\b':
			b = append(b, '\\', 'b')
		case r == '\f':
			b = append(b, '\\', 'f')
		case r < 0x20:
			b = appendU(b, r)
		case o.ascii && r >= 0x7F:
			if r >= 0x10000 {
				r -= 0x10000
				b = appendU(b, 0xD800|(r>>10)&0x3FF)
				b = appendU(b, 0xDC00|r&0x3FF)
			} else {
				b = appendU(b, r)
			}
		case r >= 0xD800 && r <= 0xDFFF:
			return nil, errEncode // UnicodeEncodeError: surrogates not allowed (str.encode("utf-8"))
		default:
			b = append(b, s[i:i+sz]...)
		}
		i += sz
	}
	return append(b, '"'), nil
}

// pyFloatRepr is float.__repr__ (shortest round-trip digits; exponent form below 1e-4 or from 1e16).
func pyFloatRepr(f float64) string {
	if f == 0 {
		if math.Signbit(f) {
			return "-0.0"
		}
		return "0.0"
	}
	e := strconv.FormatFloat(f, 'e', -1, 64) // -d.ddde±XX
	neg := e[0] == '-'
	if neg {
		e = e[1:]
	}
	k := strings.IndexByte(e, 'e')
	digits := strings.Replace(e[:k], ".", "", 1)
	exp, _ := strconv.Atoi(e[k+1:])
	var out string
	if exp >= -4 && exp < 16 {
		if exp >= 0 {
			if len(digits) <= exp+1 {
				out = digits + strings.Repeat("0", exp+1-len(digits)) + ".0"
			} else {
				out = digits[:exp+1] + "." + digits[exp+1:]
			}
		} else {
			out = "0." + strings.Repeat("0", -exp-1) + digits
		}
	} else {
		m := digits[:1]
		if len(digits) > 1 {
			m += "." + digits[1:]
		}
		sign := "+"
		if exp < 0 {
			sign, exp = "-", -exp
		}
		es := strconv.Itoa(exp)
		if len(es) < 2 {
			es = "0" + es
		}
		out = m + "e" + sign + es
	}
	if neg {
		return "-" + out
	}
	return out
}

// pyRound2 is round(x, 2) (correctly rounded, ties to even on the exact binary value).
func pyRound2(x float64) float64 {
	f, _ := strconv.ParseFloat(strconv.FormatFloat(x, 'f', 2, 64), 64)
	return f
}

// floatToInt is int(f) for a finite float: exact truncation toward zero.
func floatToInt(f float64) Int {
	if math.IsNaN(f) {
		raise("ValueError: cannot convert float NaN to integer")
	}
	if math.IsInf(f, 0) {
		raise("OverflowError: cannot convert float infinity to integer")
	}
	if f > -9e15 && f < 9e15 {
		return canonInt(strconv.FormatInt(int64(f), 10))
	}
	bi, _ := new(big.Float).SetFloat64(f).Int(nil)
	return canonInt(bi.String())
}
