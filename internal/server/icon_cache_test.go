package server

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/upstream"
)

// The two icon sizes deliberately share their mtime, but not their bytes or ETags.
// Reusing the wrong variant's validator must not suppress the correct image body.
func TestStockLauncherIconCache(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "icon-cache.json"))
			if err != nil {
				t.Fatal(err)
			}
			var fixture struct {
				Version, Commit string
				Seconds         int64
				Records         []struct {
					Name, Method, File, SHA256 string
					Headers, Metadata          map[string]string
					Status                     int
				}
			}
			if err = json.Unmarshal(raw, &fixture); err != nil {
				t.Fatal(err)
			}
			if fixture.Version != version || fixture.Commit != commit || len(fixture.Records) != 8 {
				t.Fatal("unexpected fixture identity or cases")
			}
			root := t.TempDir()
			folder := filepath.Join(root, "public", "img")
			if err = os.MkdirAll(folder, 0755); err != nil {
				t.Fatal(err)
			}
			for _, icon := range []string{"apple-icon-192x192.png", "apple-icon-512x512.png"} {
				body, err := upstream.Assets.ReadFile("public/img/" + icon)
				if err != nil {
					t.Fatal(err)
				}
				file := filepath.Join(folder, icon)
				if err = os.WriteFile(file, body, 0644); err != nil {
					t.Fatal(err)
				}
				tm := time.Unix(fixture.Seconds, 0)
				if err = os.Chtimes(file, tm, tm); err != nil {
					t.Fatal(err)
				}
			}
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: root, DataRoot: t.TempDir()})
			for _, r := range fixture.Records {
				t.Run(r.Name, func(t *testing.T) {
					req := httptest.NewRequest(r.Method, "/img/"+r.File, nil)
					for k, v := range r.Headers {
						req.Header.Set(k, v)
					}
					w := httptest.NewRecorder()
					h.ServeHTTP(w, req)
					got := map[string]string{}
					for _, k := range []string{"etag", "last-modified", "cache-control", "content-type", "content-length", "accept-ranges"} {
						if v := w.Header().Get(k); v != "" {
							got[k] = v
						}
					}
					if w.Code != r.Status || fmt.Sprintf("%x", sha256.Sum256(w.Body.Bytes())) != r.SHA256 || !reflect.DeepEqual(got, r.Metadata) {
						t.Fatalf("got %d %v (%d bytes); stock %d %v", w.Code, got, w.Body.Len(), r.Status, r.Metadata)
					}
				})
			}
		})
	}
}
