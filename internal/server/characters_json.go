package server

// Ordered JavaScript-object helpers used by the pinned characters domain.
//
// The pinned handlers build and mutate plain JavaScript objects and let
// JSON.stringify decide the resulting member order and undefined handling, so
// the character routes must preserve insertion order and distinguish a missing
// member from a member whose value is `undefined`. The orderedNodeJSON type
// already models JS member order; this file adds the `undefined` kind and the
// lodash-style accessors that the pinned character code uses.

import (
	"bytes"
	"encoding/binary"
	"io"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// nodeUndefinedKind marks a member whose JavaScript value is `undefined`.
// JSON.stringify omits such members from objects and writes `null` inside
// arrays, which is exactly how the pinned `readFromV2` backfill behaves: it
// assigns the missing extension default and then overwrites it with the
// undefined Spec V2 value.
const nodeUndefinedKind = 'u'

func nodeUndefined() orderedNodeJSON { return orderedNodeJSON{kind: nodeUndefinedKind} }

func nodeObject() orderedNodeJSON { return orderedNodeJSON{kind: 'o'} }

func nodeArray(values ...orderedNodeJSON) orderedNodeJSON {
	return orderedNodeJSON{kind: 'a', array: values}
}

func nodeString(value string) orderedNodeJSON {
	return orderedNodeJSON{kind: 's', scalar: value}
}

func nodeBool(value bool) orderedNodeJSON {
	return orderedNodeJSON{kind: 'b', scalar: value}
}

func nodeNumber(value float64) orderedNodeJSON {
	return orderedNodeJSON{kind: 'v', scalar: value}
}

func (value orderedNodeJSON) isUndefined() bool { return value.kind == nodeUndefinedKind }
func (value orderedNodeJSON) isNull() bool      { return value.kind == 'n' }
func (value orderedNodeJSON) isString() bool    { return value.kind == 's' }

// isPlainObject mirrors lodash's isPlainObject for JSON-decoded values: objects
// count, arrays and every scalar do not.
func (value orderedNodeJSON) isPlainObject() bool { return value.kind == 'o' }

func (value orderedNodeJSON) stringValue() (string, bool) {
	if value.kind != 's' {
		return "", false
	}
	text, ok := value.scalar.(string)
	return text, ok
}

// nodeGet resolves a lodash `_.get` path. The second result reports whether the
// path resolved at all; both a missing path and a resolved `undefined` member
// yield the undefined value, which is what `_.get`'s default applies to.
func nodeGet(root orderedNodeJSON, path ...string) orderedNodeJSON {
	current := root
	for _, key := range path {
		if current.kind != 'o' {
			return nodeUndefined()
		}
		member, exists := current.member(key)
		if !exists {
			return nodeUndefined()
		}
		current = member
	}
	return current
}

// nodeGetString resolves a path and falls back to the supplied default when the
// path does not resolve, matching `_.get(object, path, default)`.
func nodeGetString(root orderedNodeJSON, fallback string, path ...string) orderedNodeJSON {
	value := nodeGet(root, path...)
	if value.isUndefined() {
		return nodeString(fallback)
	}
	return value
}

func nodeGetBool(root orderedNodeJSON, fallback bool, path ...string) orderedNodeJSON {
	value := nodeGet(root, path...)
	if value.isUndefined() {
		return nodeBool(fallback)
	}
	return value
}

func nodeGetArray(root orderedNodeJSON, path ...string) orderedNodeJSON {
	value := nodeGet(root, path...)
	if value.isUndefined() {
		return nodeArray()
	}
	return value
}

// nodeSet writes a lodash `_.set` path, creating intermediate plain objects.
func nodeSet(root *orderedNodeJSON, path []string, value orderedNodeJSON) {
	if root.kind != 'o' || len(path) == 0 {
		return
	}
	key := path[0]
	if len(path) == 1 {
		root.setMember(key, value)
		return
	}
	for index := range root.object {
		if root.object[index].key != key {
			continue
		}
		if root.object[index].value.kind != 'o' {
			root.object[index].value = nodeObject()
		}
		nodeSet(&root.object[index].value, path[1:], value)
		return
	}
	child := nodeObject()
	nodeSet(&child, path[1:], value)
	root.setMember(key, child)
}

// nodeUnset removes a lodash `_.unset` path, reporting whether a member existed.
func nodeUnset(root *orderedNodeJSON, path ...string) bool {
	if root.kind != 'o' || len(path) == 0 {
		return false
	}
	if len(path) == 1 {
		return root.deleteMember(path[0])
	}
	for index := range root.object {
		if root.object[index].key == path[0] {
			return nodeUnset(&root.object[index].value, path[1:]...)
		}
	}
	return false
}

func nodeCloneDeep(value orderedNodeJSON) orderedNodeJSON {
	clone := value
	switch value.kind {
	case 'o':
		clone.object = make([]orderedNodeJSONEntry, len(value.object))
		for index, entry := range value.object {
			clone.object[index] = orderedNodeJSONEntry{key: entry.key, value: nodeCloneDeep(entry.value)}
		}
	case 'a':
		clone.array = make([]orderedNodeJSON, len(value.array))
		for index, item := range value.array {
			clone.array[index] = nodeCloneDeep(item)
		}
	}
	return clone
}

// characterString mirrors JavaScript's `String(value)` for JSON-decoded values,
// including the TypeError a plain object with a shadowed `toString` produces.
func characterString(value orderedNodeJSON) (string, error) {
	switch value.kind {
	case nodeUndefinedKind:
		return "undefined", nil
	case 'n':
		return "null", nil
	case 's':
		return value.scalar.(string), nil
	case 'h':
		return string(utf16.Decode([]uint16{value.scalar.(uint16)})), nil
	case 'b':
		return strconv.FormatBool(value.scalar.(bool)), nil
	case 'v':
		number := value.scalar.(float64)
		return javascriptNumberString(number), nil
	case 'a':
		parts := make([]string, len(value.array))
		for index, item := range value.array {
			part, err := characterString(item)
			if err != nil {
				return "", err
			}
			parts[index] = part
		}
		return strings.Join(parts, ","), nil
	case 'o':
		if _, exists := value.member("toString"); exists {
			return "", io.ErrUnexpectedEOF
		}
		return "[object Object]", nil
	default:
		return "", io.ErrUnexpectedEOF
	}
}

// marshalCharacterJSON mirrors JSON.stringify for the character domain: object
// members whose value is `undefined` are omitted, while array holes become null.
func marshalCharacterJSON(value orderedNodeJSON) ([]byte, error) {
	return marshalCharacterJSONPreallocated(value, 0)
}

// marshalCharacterJSONPreallocated is marshalCharacterJSON with the output buffer pre-sized to `capacity`
// bytes (0 means no pre-sizing, which is the untouched behaviour). /api/characters/all knows the card text it
// is about to repeat as `json_data`, so it can size the response buffer instead of paying bytes.Buffer's
// geometric growth for a body measured at 58,887,196 B for 10,000 cards (the grow cost was the largest single
// allocation line in the alpha.19 warm profile, 770.5 MB across the profiled window). Pre-sizing CANNOT change
// the emitted bytes: bytes.Buffer.Grow only reserves capacity and every write below is the same write.
func marshalCharacterJSONPreallocated(value orderedNodeJSON, capacity int) ([]byte, error) {
	var body bytes.Buffer
	if capacity > 0 {
		body.Grow(capacity)
	}
	if err := writeCharacterJSON(&body, value); err != nil {
		return nil, err
	}
	return body.Bytes(), nil
}

func writeCharacterJSON(body *bytes.Buffer, value orderedNodeJSON) error {
	switch value.kind {
	case 'o':
		body.WriteByte('{')
		entries, _ := value.entries()
		written := 0
		for _, entry := range entries {
			if entry.value.kind == nodeUndefinedKind {
				continue
			}
			if written > 0 {
				body.WriteByte(',')
			}
			written++
			writeCharacterJSONString(body, entry.key)
			body.WriteByte(':')
			if err := writeCharacterJSON(body, entry.value); err != nil {
				return err
			}
		}
		body.WriteByte('}')
	case 'a':
		body.WriteByte('[')
		for index, item := range value.array {
			if index > 0 {
				body.WriteByte(',')
			}
			if item.kind == nodeUndefinedKind {
				body.WriteString("null")
				continue
			}
			if err := writeCharacterJSON(body, item); err != nil {
				return err
			}
		}
		body.WriteByte(']')
	case 's':
		writeCharacterJSONString(body, value.scalar.(string))
	case nodeChatPreviewSplitKind:
		// JSON.stringify escapes the lone low surrogate left at the cut.
		preview := value.scalar.(chatPreviewSplit)
		body.WriteString(`"...\u`)
		body.WriteString(strconv.FormatUint(uint64(preview.low), 16))
		body.Write(appendCharacterJSONString(nil, preview.tail)[1:])
	case 'h':
		unit := value.scalar.(uint16)
		hex := strconv.FormatUint(uint64(unit), 16)
		body.WriteString(`"\u` + strings.Repeat("0", 4-len(hex)) + hex + `"`)
	case 'v':
		encoded, err := marshalECMAScriptNumber(value.scalar.(float64))
		if err != nil {
			return err
		}
		body.Write(encoded)
	case nodeUndefinedKind:
		body.WriteString("null")
	default:
		encoded, err := marshalNodeJSON(value.scalar)
		if err != nil {
			return err
		}
		body.Write(encoded)
	}
	return nil
}

// writeCharacterJSONString appends the JSON string encoding of value, byte-identical to
// marshalNodeJSONString(value): the escapes encoding/json emits with SetEscapeHTML(false) (short forms \b \t
// \n \f \r, \u00XX for the other C0 controls, \" and \\), U+2028/U+2029 left RAW (marshalNodeJSONString
// un-escapes them because JSON.stringify emits them raw), and each invalid UTF-8 byte replaced by U+FFFD.
// It exists because /api/characters/all encodes tens of thousands of strings per request and the reference
// path built an encoder plus two ReplaceAll passes for every one of them; this was 30% of the 10,000-card
// request's allocations. The differential test characterJSONStringEncodingMatchesReference pins the two.
func writeCharacterJSONString(body *bytes.Buffer, value string) {
	const hexDigits = "0123456789abcdef"
	body.WriteByte('"')
	start := 0
	for index := 0; index < len(value); index++ {
		// Card descriptions and json_data contain long literal ASCII runs.
		// Skip eight bytes only if NONE needs special treatment; all other
		// bytes are still encoded by the exact Node string path below.
		if len(value)-index >= 8 && characterJSONLiteralWord(binary.LittleEndian.Uint64([]byte(value[index:index+8]))) {
			index += 7
			continue
		}
		character := value[index]
		if character < utf8.RuneSelf {
			if character >= 0x20 && character != '"' && character != '\\' {
				continue
			}
			body.WriteString(value[start:index])
			switch character {
			case '"':
				body.WriteString(`\"`)
			case '\\':
				body.WriteString(`\\`)
			case '\b':
				body.WriteString(`\b`)
			case '\t':
				body.WriteString(`\t`)
			case '\n':
				body.WriteString(`\n`)
			case '\f':
				body.WriteString(`\f`)
			case '\r':
				body.WriteString(`\r`)
			default:
				body.WriteString(`\u00`)
				body.WriteByte(hexDigits[character>>4])
				body.WriteByte(hexDigits[character&0xF])
			}
			start = index + 1
			continue
		}
		runeValue, size := utf8.DecodeRuneInString(value[index:])
		if runeValue == utf8.RuneError && size == 1 {
			// encoding/json replaces each invalid byte with U+FFFD and keeps scanning at the next byte.
			body.WriteString(value[start:index])
			body.WriteString("\uFFFD")
			start = index + 1
			continue
		}
		index += size - 1
	}
	body.WriteString(value[start:])
	body.WriteByte('"')
}

// characterJSONLiteralWord reports whether all eight bytes are ASCII and need
// no JSON escaping. Once the high bits are clear, adding 0x60 to each byte
// cannot carry into an adjacent lane, and leaves its high bit clear exactly
// when the byte is a C0 control. XOR maps quotes and backslashes to zero.
func characterJSONLiteralWord(word uint64) bool {
	const high = 0x8080808080808080
	if word&high != 0 || ((word+0x6060606060606060)&high) != high {
		return false
	}
	return !characterJSONWordHasZeroByte(word^0x2222222222222222) &&
		!characterJSONWordHasZeroByte(word^0x5c5c5c5c5c5c5c5c)
}

func characterJSONWordHasZeroByte(word uint64) bool {
	return (word-0x0101010101010101)&^word&0x8080808080808080 != 0
}

// deepMerge mirrors the pinned util.js deepMerge: plain objects merge
// recursively, arrays and scalars replace, and `key in target` decides whether
// an existing member keeps its position.
func deepMerge(target, source orderedNodeJSON) orderedNodeJSON {
	output := nodeObject()
	if target.kind == 'o' {
		for _, entry := range target.object {
			output.setMember(entry.key, entry.value)
		}
	}
	if !target.isMergeObject() || !source.isMergeObject() {
		return output
	}
	for _, entry := range source.object {
		if entry.value.isMergeObject() {
			if _, exists := target.member(entry.key); !exists {
				output.setMember(entry.key, nodeCloneDeep(entry.value))
			} else {
				existing, _ := target.member(entry.key)
				output.setMember(entry.key, deepMerge(existing, entry.value))
			}
			continue
		}
		output.setMember(entry.key, nodeCloneDeep(entry.value))
	}
	return output
}

// isMergeObject mirrors util.js isObject: truthy, typeof object, not an array.
func (value orderedNodeJSON) isMergeObject() bool { return value.kind == 'o' }
