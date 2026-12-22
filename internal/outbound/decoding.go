package outbound

import (
	"bufio"
	"compress/flate"
	"compress/gzip"
	"compress/zlib"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"

	"github.com/andybalholm/brotli"
)

// DecodeResponseBody takes ownership of the HTTP body, including on error.
// The provider and CORS proxy paths both follow node-fetch 3.3.2 index.js
// lines 279-364. Preserve the proxy's idle reader underneath the decoder.
func DecodeResponseBody(reply *http.Response, method string) (io.ReadCloser, error) {
	source := reply.Body
	// node-fetch headers.js joins repeated fields before index.js selects a
	// single decoder. Taking only the first line can strip the wrong layer.
	encoding := strings.ToLower(strings.Join(reply.Header.Values("Content-Encoding"), ", "))
	if method == http.MethodHead || reply.StatusCode == http.StatusNoContent ||
		reply.StatusCode == http.StatusNotModified || encoding == "" || encoding == "identity" {
		return source, nil
	}
	switch encoding {
	case "gzip", "x-gzip", "deflate", "x-deflate", "br":
		// The bytes exposed by this API are decoded. Do not forward the
		// compressed length or label them as requiring a second decoder.
		reply.Header.Del("Content-Encoding")
		reply.Header.Del("Content-Length")
		reply.ContentLength = -1
		reply.Uncompressed = true
		return &decodedBody{source: source, encoding: encoding}, nil
	default:
		// index.js:363-365 passes unrecognized codings and coding lists
		// through untouched. Keep the original stream, fields and ownership.
		return source, nil
	}
}

// Initialize on the first read. A peer may flush just the response headers
// and wait indefinitely before the first SSE event. Cancel and Close must
// still be usable during that wait.
type decodedBody struct {
	source   io.ReadCloser
	encoding string
	mu       sync.Mutex
	reader   io.Reader
	err      error
	close    sync.Once
	closeErr error
}

func (b *decodedBody) open() (io.Reader, error) {
	switch b.encoding {
	case "br":
		return brotli.NewReader(b.source), nil
	case "gzip", "x-gzip":
		return gzip.NewReader(b.source)
	default:
		// Peek without consuming anything. A failed zlib.NewReader has
		// already consumed the beginning of a raw DEFLATE stream.
		input := bufio.NewReader(b.source)
		first, err := input.Peek(1)
		if err != nil {
			return nil, err
		}
		if first[0]&0x0f == 0x08 {
			return zlib.NewReader(input)
		}
		return flate.NewReader(input), nil
	}
}

func (b *decodedBody) Read(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.err != nil {
		return 0, b.err
	}
	if len(p) == 0 {
		return 0, nil
	}
	var n int
	if b.reader == nil {
		b.reader, b.err = b.open()
		if b.err != nil {
			// gzip.NewReader may return a typed nil with its header error.
			b.reader = nil
		}
	}
	if b.err == nil {
		n, b.err = b.reader.Read(p)
	}
	if b.err != nil && b.err != io.EOF {
		b.err = fmt.Errorf("decode content-encoding %s: %w", b.encoding, b.err)
	}
	return n, b.err
}

func (b *decodedBody) Close() error {
	b.close.Do(func() {
		// Close the socket first, before waiting on a blocked decoder.
		b.closeErr = b.source.Close()
		b.mu.Lock()
		defer b.mu.Unlock()
		if decoder, ok := b.reader.(io.Closer); ok {
			b.closeErr = errors.Join(b.closeErr, decoder.Close())
		}
		b.err = http.ErrBodyReadAfterClose
	})
	return b.closeErr
}
