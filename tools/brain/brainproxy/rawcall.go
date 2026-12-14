package main

// Port of server/rawcall.py has_raw + parse, hand-scanned so it matches Python's re exactly (Unicode \s and \w,
// re.I folding incl. the dotless/dotted i, `$` also matching before a final "\n", the (?=<param) lookahead that
// Go's regexp can't express):
//
//	TAG    = </?\s*(?:function|param|parameter|tool_call)\b[^>]*>                                        re.I
//	_CALL  = <function\s+name\s*=\s*["']?([\w.-]+)["']?\s*>(.*?)(?:</function>|$)                         re.I|re.S
//	_PARAM = <param(?:eter)?\s+name\s*=\s*["']?([\w.-]+)["']?\s*>(.*?)(?:</param(?:eter)?>|(?=<param)|$)  re.I|re.S

import "sort"

// isPySpace is Python's \s / str.isspace().
func isPySpace(r rune) bool {
	switch {
	case r >= 0x09 && r <= 0x0D, r >= 0x1C && r <= 0x20, r == 0x85, r == 0xA0, r == 0x1680,
		r >= 0x2000 && r <= 0x200A, r == 0x2028, r == 0x2029, r == 0x202F, r == 0x205F, r == 0x3000:
		return true
	}
	return false
}

// isPyWord is Python's \w (table generated from Python by gen_pyword.py).
func isPyWord(r rune) bool {
	if r < 0x80 {
		return r >= '0' && r <= '9' || r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' || r == '_'
	}
	i := sort.Search(len(pyWordRanges), func(i int) bool { return pyWordRanges[i][1] >= r })
	return i < len(pyWordRanges) && pyWordRanges[i][0] <= r
}

// ciEq: does r match the (lowercase ASCII) pattern letter c under Python's re.I?
func ciEq(r rune, c byte) bool {
	if r == rune(c) {
		return true
	}
	if c >= 'a' && c <= 'z' && r == rune(c-32) {
		return true
	}
	return c == 'i' && (r == 0x130 || r == 0x131)
}

// matchCI: does s[i:] start with word (lowercase ASCII, case-insensitive the Python way)? Returns the end.
func matchCI(s string, i int, word string) (int, bool) {
	for k := 0; k < len(word); k++ {
		if i >= len(s) {
			return i, false
		}
		r, sz := decodeRune(s, i)
		if !ciEq(r, word[k]) {
			return i, false
		}
		i += sz
	}
	return i, true
}

func skipSpace(s string, i int) int {
	for i < len(s) {
		r, sz := decodeRune(s, i)
		if !isPySpace(r) {
			break
		}
		i += sz
	}
	return i
}

func isNameRune(r rune) bool { return r == '.' || r == '-' || isPyWord(r) }

// hasRaw is rawcall.has_raw for a str (callers check the type).
func hasRaw(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] != '<' {
			continue
		}
		j := i + 1
		if j < len(s) && s[j] == '/' {
			j++
		}
		j = skipSpace(s, j)
		for _, kw := range [...]string{"function", "param", "parameter", "tool_call"} {
			e, ok := matchCI(s, j, kw)
			if !ok {
				continue
			}
			// \b: the next char is not a word char; then [^>]*> needs a '>' somewhere after
			if e < len(s) {
				if r, _ := decodeRune(s, e); isPyWord(r) {
					continue
				}
			} else {
				continue
			}
			for k := e; k < len(s); k++ {
				if s[k] == '>' {
					return true
				}
			}
		}
	}
	return false
}

// openTag matches `<KW\s+name\s*=\s*["']?([\w.-]+)["']?\s*>` at i (s[i] == '<', kw already matched up to kwEnd).
// Returns the name and the end of the tag.
func tagRest(s string, j int) (string, int, bool) {
	k := skipSpace(s, j)
	if k == j {
		return "", 0, false // \s+
	}
	k, ok := matchCI(s, k, "name")
	if !ok {
		return "", 0, false
	}
	k = skipSpace(s, k)
	if k >= len(s) || s[k] != '=' {
		return "", 0, false
	}
	k = skipSpace(s, k+1)
	if k < len(s) && (s[k] == '"' || s[k] == '\'') {
		k++
	}
	ns := k
	for k < len(s) {
		r, sz := decodeRune(s, k)
		if !isNameRune(r) {
			break
		}
		k += sz
	}
	if k == ns {
		return "", 0, false
	}
	name := s[ns:k]
	if k < len(s) && (s[k] == '"' || s[k] == '\'') {
		k++
	}
	k = skipSpace(s, k)
	if k >= len(s) || s[k] != '>' {
		return "", 0, false
	}
	return name, k + 1, true
}

// atDollar: Python `$` without re.M: end of string, or just before a final "\n".
func atDollar(s string, p int) bool {
	return p == len(s) || (p == len(s)-1 && s[p] == '\n')
}

type rawCall struct {
	name, inner string
}

// findCalls is _CALL.findall(s).
func findCalls(s string) []rawCall {
	var out []rawCall
	pos := 0
	for pos < len(s) {
		found := false
		for i := pos; i < len(s); i++ {
			if s[i] != '<' {
				continue
			}
			j, ok := matchCI(s, i+1, "function")
			if !ok {
				continue
			}
			name, e, ok := tagRest(s, j)
			if !ok {
				continue
			}
			// (.*?)(?:</function>|$)
			p := e
			end := -1
			for ; p <= len(s); p++ {
				if c, ok := matchCI(s, p, "</function>"); ok {
					end = c
					break
				}
				if atDollar(s, p) {
					end = p
					break
				}
				if p < len(s) {
					_, sz := decodeRune(s, p)
					p += sz - 1
				}
			}
			out = append(out, rawCall{name, s[e:p]})
			pos = end
			found = true
			break
		}
		if !found {
			break
		}
	}
	return out
}

type rawParam struct {
	name, val string
}

// findParams is _PARAM.findall(s).
func findParams(s string) []rawParam {
	var out []rawParam
	pos := 0
	for pos < len(s) {
		found := false
		for i := pos; i < len(s); i++ {
			if s[i] != '<' {
				continue
			}
			j, ok := matchCI(s, i+1, "param")
			if !ok {
				continue
			}
			var name string
			var e int
			matched := false
			if j2, ok2 := matchCI(s, j, "eter"); ok2 { // (?:eter)? greedy, then without
				name, e, matched = tagRest(s, j2)
			}
			if !matched {
				name, e, matched = tagRest(s, j)
			}
			if !matched {
				continue
			}
			p := e
			end := -1
			for ; p <= len(s); p++ {
				if c, ok := matchCI(s, p, "</parameter>"); ok {
					end = c
					break
				}
				if c, ok := matchCI(s, p, "</param>"); ok {
					end = c
					break
				}
				if _, ok := matchCI(s, p, "<param"); ok {
					end = p
					break
				}
				if atDollar(s, p) {
					end = p
					break
				}
				if p < len(s) {
					_, sz := decodeRune(s, p)
					p += sz - 1
				}
			}
			out = append(out, rawParam{name, s[e:p]})
			pos = end
			found = true
			break
		}
		if !found {
			break
		}
	}
	return out
}

// pyStrip is str.strip().
func pyStrip(s string) string {
	i := skipSpace(s, 0)
	j := len(s)
	for j > i {
		// step back one code point
		k := j - 1
		for k > i && s[k]&0xC0 == 0x80 {
			k--
		}
		r, _ := decodeRune(s, k)
		if !isPySpace(r) {
			break
		}
		j = k
	}
	return s[i:j]
}

// parseRaw is rawcall.parse: Ollama-shaped [{"function": {"name", "arguments": {..}}}].
func parseRaw(s string) []any {
	var calls []any
	for _, c := range findCalls(s) {
		args := NewObj()
		for _, p := range findParams(c.inner) {
			args.Set(p.name, pyStrip(p.val))
		}
		calls = append(calls, O("function", O("name", c.name, "arguments", args)))
	}
	return calls
}
