package server

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/andybalholm/brotli"
	"github.com/cocokoishi/gotavern/upstream"
)

// In addition to the Node captures in compression_ordinary_test.go and
// compression_oracle_test.go, compare the Go wire bytes to the uncached
// streaming encoder. Node's compressed output has no portable byte identity.
func staticRepresentation(tb testing.TB, root, name, method, encoding, byteRange, tag string) *httptest.ResponseRecorder {
	tb.Helper()
	request := httptest.NewRequest(method, "/"+name+"?revision=2", nil)
	request.Header.Set("Accept-Encoding", encoding)
	if byteRange != "" {
		request.Header.Set("Range", byteRange)
	}
	if tag != "" {
		request.Header.Set("If-None-Match", tag)
	}
	writer := httptest.NewRecorder()
	options := HTTPHandlerOptions{InstallRoot: root}
	pinnedCompressionMiddleware(pinnedResponseTimeMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		servePinnedFrontendStatic(w, r, nil, options)
	}))).ServeHTTP(writer, request)
	return writer
}

func TestEmbeddedGzipRepresentations(t *testing.T) {
	checkEmbeddedRepresentations(t, "gzip", "gzip, deflate", func(dst io.Writer) io.WriteCloser {
		return gzip.NewWriter(dst)
	})
}

func TestEmbeddedBrotliRepresentations(t *testing.T) {
	checkEmbeddedRepresentations(t, "br", "gzip, deflate, br", func(dst io.Writer) io.WriteCloser {
		return brotli.NewWriterLevel(dst, 4)
	})
}

func checkEmbeddedRepresentations(t *testing.T, encoding, offer string, newEncoder func(io.Writer) io.WriteCloser) {
	t.Helper()
	root := t.TempDir()
	for _, name := range []string{"lib.js", "index.html", "style.css", "script.js"} {
		t.Run(name, func(t *testing.T) {
			plain := staticRepresentation(t, root, name, "GET", "identity", "", "")
			tag := plain.Header().Get("ETag")
			if plain.Code != 200 || plain.Body.Len() < 65536 || tag == "" {
				t.Fatalf("expected a large, revalidatable embedded asset: %d %d %q", plain.Code, plain.Body.Len(), tag)
			}
			var reference bytes.Buffer
			encoder := newEncoder(&reference)
			if _, err := io.Copy(encoder, struct{ io.Reader }{bytes.NewReader(plain.Body.Bytes())}); err != nil {
				t.Fatal(err)
			}
			if err := encoder.Close(); err != nil {
				t.Fatal(err)
			}
			t.Logf("%s: %d bytes, %d %s bytes", name, plain.Body.Len(), reference.Len(), encoding)

			var group sync.WaitGroup
			for i := 0; i < 6; i++ {
				group.Go(func() {
					got := staticRepresentation(t, root, name, "GET", offer, "", "")
					h := got.Header()
					if got.Code != 200 || h.Get("Content-Encoding") != encoding || h.Get("Content-Length") != "" ||
						h.Get("ETag") != tag || !strings.Contains(h.Get("Vary"), "Accept-Encoding") ||
						h.Get("X-Response-Time") == "" || !got.Flushed || !bytes.Equal(got.Body.Bytes(), reference.Bytes()) {
						t.Errorf("%s representation changed: %d, %d bytes, %v", encoding, got.Code, got.Body.Len(), h)
					}
				})
			}
			group.Wait()
			conditional := staticRepresentation(t, root, name, "GET", encoding, "", tag)
			if conditional.Code != 304 || conditional.Body.Len() != 0 || conditional.Header().Get("Content-Encoding") != "" {
				t.Fatalf("conditional: %d %v", conditional.Code, conditional.Header())
			}
			head := staticRepresentation(t, root, name, "HEAD", encoding, "", "")
			if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Encoding") != "" {
				t.Fatalf("HEAD: %d %v", head.Code, head.Header())
			}
			part := staticRepresentation(t, root, name, "GET", encoding, "bytes=124-2171", "")
			if part.Code != 206 || part.Header().Get("Content-Encoding") != encoding ||
				!bytes.Equal(decodeCompressedBody(t, encoding, part.Body.Bytes()), plain.Body.Bytes()[124:2172]) {
				t.Fatalf("compressed range: %d %v", part.Code, part.Header())
			}
			deflated := staticRepresentation(t, root, name, "GET", "gzip;q=0, deflate", "", "")
			if deflated.Header().Get("Content-Encoding") != "deflate" ||
				!bytes.Equal(decodeCompressedBody(t, "deflate", deflated.Body.Bytes()), plain.Body.Bytes()) {
				t.Fatalf("deflate after %s: %v", encoding, deflated.Header())
			}
			if name == "lib.js" {
				// Stock serves generated lib.js for GET even with a public/ placeholder.
				return
			}
			if err := os.MkdirAll(filepath.Join(root, "public"), 0o755); err != nil {
				t.Fatal(err)
			}
			target := filepath.Join(root, "public", name)
			for _, marker := range []byte{'A', 'B'} {
				overlay := bytes.Repeat([]byte{marker}, plain.Body.Len())
				if err := os.WriteFile(target, overlay, 0o600); err != nil {
					t.Fatal(err)
				}
				got := staticRepresentation(t, root, name, "GET", encoding, "", tag)
				if got.Code != 200 || !bytes.Equal(decodeCompressedBody(t, encoding, got.Body.Bytes()), overlay) {
					t.Fatalf("disk override %c served stale or embedded bytes", marker)
				}
			}
			if err := os.Remove(target); err != nil {
				t.Fatal(err)
			}
			fallback := staticRepresentation(t, root, name, "GET", encoding, "", "")
			if !bytes.Equal(fallback.Body.Bytes(), reference.Bytes()) {
				t.Fatalf("removed override still affects embedded %s response", encoding)
			}
		})
	}
}

// Walk the assets independently of the manifest. A missing or aliased
// module must be visible even when the four large files above are correct.
func TestEmbeddedCompressionManifest(t *testing.T) {
	seen := make(map[string]bool)
	count := 0
	retained := make(map[string]int)
	check := func(name string) {
		seen[name] = true
		raw, err := upstream.Assets.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		if len(raw) < pinnedCompressionThresholdBytes {
			return
		}
		slots := embeddedCodings()[name]
		if slots == nil || slots.gzip == nil || slots.brotli == nil {
			t.Fatalf("%s has incomplete encoding variants", name)
		}
		for encoding, slot := range map[string]func() []byte{"gzip": slots.gzip, "br": slots.brotli} {
			body := slot()
			if !bytes.Equal(decodeCompressedBody(t, encoding, body), raw) {
				t.Fatalf("%s %s changed the decoded asset", name, encoding)
			}
			if again := slot(); len(again) != len(body) || &again[0] != &body[0] {
				t.Fatalf("%s %s was recompressed on a second read", name, encoding)
			}
			retained[encoding] += len(body)
		}
		count++
	}
	check("generated/lib.js")
	err := fs.WalkDir(upstream.Assets, "public", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.IsDir() && name != "public/lib.js" &&
			(strings.HasSuffix(name, ".js") || strings.HasSuffix(name, ".css") || strings.HasSuffix(name, ".html")) {
			check(name)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for name := range embeddedCodings() {
		if !seen[name] {
			t.Fatalf("unexpected compression slot %q outside the immutable asset selection", name)
		}
	}
	if count <= 4 {
		t.Fatal("module assets were not exercised")
	}
	t.Logf("%d compressible embedded files, %d gzip and %d br payload bytes if all are requested", count, retained["gzip"], retained["br"])
}
