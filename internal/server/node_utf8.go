package server

import (
	"unicode/utf8"

	"golang.org/x/text/encoding/unicode"
)

// decodeNodeUTF8 mirrors fs.readFile(..., 'utf8'): replace each maximal
// invalid subpart separately and retain a BOM. Valid files take no extra copy.
func decodeNodeUTF8(body []byte) ([]byte, error) {
	if utf8.Valid(body) {
		return body, nil
	}
	return unicode.UTF8.NewDecoder().Bytes(body)
}
