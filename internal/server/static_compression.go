package server

import (
	"bytes"
	"io"
	"net/http"
	"path"
	"sync"
)

// The manifest bounds the keys. A URL, query string or disk override
// cannot supply a slot. Each encoding fills independently on its first
// qualifying GET. A new executable owns a fresh manifest and new slots.
type embeddedVariants struct {
	gzip   func() []byte
	brotli func() []byte
}

var embeddedCodings = sync.OnceValue(func() map[string]*embeddedVariants {
	variants := make(map[string]*embeddedVariants)
	add := func(name string) {
		variants[name] = &embeddedVariants{
			gzip:   cachedEncoding(name, "gzip"),
			brotli: cachedEncoding(name, "br"),
		}
	}
	// HEAD uses public/lib.js. Only the generated GET needs a slot.
	add("generated/lib.js")
	for name := range embeddedPublicTags() {
		if name == "lib.js" {
			continue
		}
		switch path.Ext(name) {
		case ".js", ".css", ".html":
			add("public/" + name)
		}
	}
	return variants
})

func cachedEncoding(name, encoding string) func() []byte {
	return sync.OnceValue(func() []byte {
		reader, err := openEmbeddedAsset(name)
		if err != nil {
			return nil
		}
		defer reader.Close()
		var buf bytes.Buffer
		encoder := startPinnedCompression(&buf, encoding)
		_, copyErr := io.Copy(encoder, reader)
		closeErr := finishPinnedCompression(encoder)
		if copyErr != nil || closeErr != nil {
			return nil // Fall back to the ordinary streaming path.
		}
		return bytes.Clone(buf.Bytes())
	})
}

// The static handler has already resolved validators and ranges. Use the
// same negotiation as the outer middleware. A pre-encoded body passes
// through it unchanged, with the original validators and chunked framing.
func (variants *embeddedVariants) send(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet || r.Header.Get("Accept-Encoding") == "" {
		return false
	}
	h := w.Header()
	encoding := pinnedResponseEncoding(r, h, http.StatusOK)
	var body []byte
	switch encoding {
	case "br":
		body = variants.brotli()
	case "gzip":
		body = variants.gzip()
	default:
		return false
	}
	if len(body) == 0 {
		return false
	}
	h.Del("Content-Length")
	h.Set("Content-Encoding", encoding)
	w.WriteHeader(http.StatusOK)
	flushPinnedResponseWriter(w)
	_, _ = w.Write(body)
	return true
}
