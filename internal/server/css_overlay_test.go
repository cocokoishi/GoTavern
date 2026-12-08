package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestStockCSSOverlayCache(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			bytes, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "css-overlay.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Version, Commit string
				Sources         struct{ Public, Override string }
				Seconds         int64
				Records         []struct {
					Name, Method, Tag, Body string
					Status                  int
					Metadata                map[string]string
				}
			}
			if err := json.Unmarshal(bytes, &f); err != nil {
				t.Fatal(err)
			}
			if f.Version != version || f.Commit != commit || len(f.Records) != 8 {
				t.Fatal("unknown CSS overlay observations")
			}
			install, data := t.TempDir(), t.TempDir()
			override := filepath.Join(data, "_css", "user.css")
			for name, body := range map[string]string{override: f.Sources.Override, filepath.Join(install, "public", "css", "user.css"): f.Sources.Public} {
				if err := os.MkdirAll(filepath.Dir(name), 0755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(name, []byte(body), 0644); err != nil {
					t.Fatal(err)
				}
				tm := time.Unix(f.Seconds, 0)
				if err := os.Chtimes(name, tm, tm); err != nil {
					t.Fatal(err)
				}
			}
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data})
			for _, r := range f.Records {
				if r.Name == "removed-override-tag-on-get" {
					if err := os.Remove(override); err != nil {
						t.Fatal(err)
					}
				}
				t.Run(r.Name, func(t *testing.T) {
					q := httptest.NewRequest(r.Method, "/css/user.css", nil)
					if r.Tag != "" {
						q.Header.Set("If-None-Match", r.Tag)
					}
					w := httptest.NewRecorder()
					h.ServeHTTP(w, q)
					meta := map[string]string{}
					for _, k := range []string{"etag", "last-modified", "content-length", "content-type", "cache-control"} {
						if v := w.Header().Get(k); v != "" {
							meta[k] = v
						}
					}
					if w.Code != r.Status || w.Body.String() != r.Body || !reflect.DeepEqual(meta, r.Metadata) {
						t.Fatalf("got %d %q %v; stock %d %q %v", w.Code, w.Body.String(), meta, r.Status, r.Body, r.Metadata)
					}
				})
			}
		})
	}
}
