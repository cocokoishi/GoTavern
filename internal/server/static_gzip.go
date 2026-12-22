package server

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"sync"
)

// Only the embedded resolver can select a variant. The key is an exact
// embed.FS name, never a URL or a validator supplied by a client. The four
// slots live as long as their immutable bytes in this executable. The next
// request still checks disk overrides first. Nothing user-owned is retained.
var embeddedGzip = map[string]func() []byte{
	"public/index.html": cachedGzip("public/index.html"),
	"public/script.js":  cachedGzip("public/script.js"),
	"public/style.css":  cachedGzip("public/style.css"),
	"generated/lib.js":  cachedGzip("generated/lib.js"),
}

func cachedGzip(name string) func() []byte {
	return sync.OnceValue(func() []byte {
		reader, err := openEmbeddedAsset(name)
		if err != nil {
			return nil
		}
		defer reader.Close()
		var buf bytes.Buffer
		encoder := pinnedGzipWriterPool.Get().(*gzip.Writer)
		encoder.Reset(&buf)
		_, copyErr := io.Copy(encoder, reader)
		closeErr := encoder.Close()
		encoder.Reset(io.Discard)
		pinnedGzipWriterPool.Put(encoder)
		if copyErr != nil || closeErr != nil {
			return nil // Fall back to the ordinary streaming path.
		}
		return bytes.Clone(buf.Bytes())
	})
}

// The static handler has already resolved validators and ranges. Use the
// same negotiation as the outer middleware. A pre-encoded body passes
// through it unchanged, with the original validators and chunked framing.
func sendEmbeddedGzip(w http.ResponseWriter, r *http.Request, variant func() []byte) bool {
	if r.Method != http.MethodGet || r.Header.Get("Accept-Encoding") == "" {
		return false
	}
	h := w.Header()
	if pinnedResponseEncoding(r, h, http.StatusOK) != "gzip" {
		return false
	}
	body := variant()
	if len(body) == 0 {
		return false
	}
	h.Del("Content-Length")
	h.Set("Content-Encoding", "gzip")
	w.WriteHeader(http.StatusOK)
	flushPinnedResponseWriter(w)
	_, _ = w.Write(body)
	return true
}
