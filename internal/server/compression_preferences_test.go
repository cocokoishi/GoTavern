package server

import (
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestStockCompressionQualityAtThreshold(t *testing.T) {
	for v, p := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Cases    []struct {
					Size                           int
					Accept, Encoding, Vary, SHA256 string
					Length                         *string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "compression-preferences.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != v || f.Baseline.Commit != p || len(f.Cases) != 36 {
				t.Fatal("unexpected fixture")
			}
			for _, s := range f.Cases {
				t.Run(strconv.Itoa(s.Size)+"/"+s.Accept, func(t *testing.T) {
					req := httptest.NewRequest("GET", "/text", nil)
					req.Header.Set("Accept-Encoding", s.Accept)
					w := httptest.NewRecorder()
					pinnedCompressionMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						w.Header().Set("Content-Type", "text/plain; charset=utf-8")
						w.Header().Set("Content-Length", strconv.Itoa(s.Size))
						io.WriteString(w, strings.Repeat("x", s.Size))
					})).ServeHTTP(w, req)
					enc := w.Header().Get("Content-Encoding")
					if enc == "" {
						enc = "identity"
					}
					if enc != s.Encoding || w.Header().Get("Vary") != s.Vary {
						t.Fatalf("encoding %s, vary %s; stock %s %s", enc, w.Header().Get("Vary"), s.Encoding, s.Vary)
					}
					length, present := w.Header()["Content-Length"]
					if (s.Length != nil) != present || present && (len(length) != 1 || length[0] != *s.Length) {
						t.Fatalf("length %v; stock %v", length, s.Length)
					}
					var reader io.Reader = bytes.NewReader(w.Body.Bytes())
					var rc io.ReadCloser
					var err error
					switch enc {
					case "gzip":
						rc, err = gzip.NewReader(reader)
					case "deflate":
						rc, err = zlib.NewReader(reader)
					}
					if err != nil {
						t.Fatal(err)
					}
					if rc != nil {
						defer rc.Close()
						reader = rc
					}
					body, err := io.ReadAll(reader)
					if err != nil {
						t.Fatal(err)
					}
					sum := sha256.Sum256(body)
					if len(body) != s.Size || hex.EncodeToString(sum[:]) != s.SHA256 {
						t.Fatal("decoded content differs")
					}
				})
			}
		})
	}
}
