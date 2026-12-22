package server

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"path"
	"sync"
)

// The manifest fixes the entire key space. Only a resolved embedded file
// can select a slot, never a user path, disk override or query string. Each
// slot fills once, on the first full gzip GET. The next executable owns a
// new manifest and new slots. HEAD serves the public lib.js placeholder,
// so only the generated GET representation needs a slot.
var embeddedGzip = sync.OnceValue(func() map[string]func() []byte {
	variants := map[string]func() []byte{"generated/lib.js": cachedGzip("generated/lib.js")}
	for name := range embeddedPublicTags() {
		if name == "lib.js" {
			continue
		}
		switch path.Ext(name) {
		case ".js", ".css", ".html":
			variants["public/"+name] = cachedGzip("public/" + name)
		}
	}
	return variants
})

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
