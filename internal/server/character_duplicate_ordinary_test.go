package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestCharacterDuplicateAndExportOrdinary(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline      struct{ Version, Commit string }
				Seeds, Before map[string]string
				Steps         []struct {
					Source                     string
					Reply, Tree, ExportHeaders map[string]string
					ExportSha256, CardName     string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "character-duplicate-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Seeds) != 2 || len(f.Steps) != 3 {
				t.Fatal("unexpected inventory")
			}
			root := t.TempDir()
			h, cookie, csrf := a19PinAuthenticatedHandler(t, root)
			dirs, err := startup.DirectoriesForUser(root, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			chars := dirs["characters"]
			if err = os.MkdirAll(chars, 0700); err != nil {
				t.Fatal(err)
			}
			for name, encoded := range f.Seeds {
				if name != "Garden Guide.png" && name != "Garden Guide_1.png" {
					t.Fatal("unexpected seed")
				}
				b, err := base64.StdEncoding.DecodeString(encoded)
				if err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(filepath.Join(chars, name), b, 0600); err != nil {
					t.Fatal(err)
				}
			}
			digest := func(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }
			check := func(want map[string]string) {
				t.Helper()
				got := map[string]string{}
				entries, err := os.ReadDir(chars)
				if err != nil {
					t.Fatal(err)
				}
				for _, e := range entries {
					b, err := os.ReadFile(filepath.Join(chars, e.Name()))
					if err != nil {
						t.Fatal(err)
					}
					got[e.Name()] = digest(b)
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("disk mismatch: got %v want %v", got, want)
				}
			}
			post := func(route string, body map[string]string) *httptest.ResponseRecorder {
				t.Helper()
				b, err := json.Marshal(body)
				if err != nil {
					t.Fatal(err)
				}
				req := httptest.NewRequest("POST", "/api/characters/"+route, bytes.NewReader(b))
				req.Header.Set("Cookie", cookie)
				req.Header.Set("X-CSRF-Token", csrf)
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if w.Code != 200 {
					t.Fatalf("%s: %d %s", route, w.Code, w.Body.String())
				}
				return w
			}
			check(f.Before)
			for i, s := range f.Steps {
				if s.Source != []string{"Garden Guide.png", "Garden Guide_2.png", "Garden Guide_1.png"}[i] || s.Reply["path"] != []string{"Garden Guide_2.png", "Garden Guide_3.png", "Garden Guide_4.png"}[i] {
					t.Fatal("unexpected scenario")
				}
				w := post("duplicate", map[string]string{"avatar_url": s.Source})
				var got map[string]string
				if err = json.Unmarshal(w.Body.Bytes(), &got); err != nil || !reflect.DeepEqual(got, s.Reply) {
					t.Fatalf("duplicate: %s", w.Body.String())
				}
				check(s.Tree)
				h, cookie, csrf = a19PinAuthenticatedHandler(t, root)
				w = post("export", map[string]string{"avatar_url": got["path"], "format": "png"})
				if digest(w.Body.Bytes()) != s.ExportSha256 {
					t.Fatalf("step %d export SHA got %s want %s", i, digest(w.Body.Bytes()), s.ExportSha256)
				}
				for _, k := range []string{"content-type", "content-disposition"} {
					if w.Header().Get(k) != s.ExportHeaders[k] {
						t.Fatalf("%s: got %q want %q", k, w.Header().Get(k), s.ExportHeaders[k])
					}
				}
				check(s.Tree)
			}
		})
	}
}
