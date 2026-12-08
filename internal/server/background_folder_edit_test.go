package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestOrdinaryBackgroundFolderEditMatchesStock(t *testing.T) {
	for v, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Seed     json.RawMessage
				PNG      string
				Cases    []struct {
					Route, Response, Disk string
					Input                 json.RawMessage
				}
			}
			raw, e := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "background-folder-edit.json"))
			if e != nil {
				t.Fatal(e)
			}
			if json.Unmarshal(raw, &f) != nil || f.Baseline.Version != v || f.Baseline.Commit != pin || len(f.Cases) != 6 {
				t.Fatal("wrong stock evidence")
			}
			root := t.TempDir()
			h, cookie, token := a19PinAuthenticatedHandler(t, root)
			dirs, e := startup.DirectoriesForUser(root, "default-user")
			if e != nil {
				t.Fatal(e)
			}
			if e = os.MkdirAll(dirs["backgrounds"], 0700); e != nil {
				t.Fatal(e)
			}
			pic := filepath.Join(dirs["backgrounds"], "spring.png")
			idx := filepath.Join(dirs["root"], "image-metadata.json")
			png, e := base64.StdEncoding.DecodeString(f.PNG)
			if e != nil {
				t.Fatal(e)
			}
			if e = os.WriteFile(pic, png, 0600); e != nil {
				t.Fatal(e)
			}
			if e = os.WriteFile(idx, f.Seed, 0600); e != nil {
				t.Fatal(e)
			}
			var id string
			for i, c := range f.Cases {
				if c.Route != []string{"create", "assign", "update", "get", "delete", "get"}[i] {
					t.Fatal("wrong route")
				}
				req := httptest.NewRequest("POST", "/api/image-metadata/folders/"+c.Route, strings.NewReader(strings.ReplaceAll(string(c.Input), "@folder@", id)))
				req.Header.Set("Cookie", cookie)
				req.Header.Set("X-CSRF-Token", token)
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if w.Code != 200 {
					t.Fatalf("%s status %d", c.Route, w.Code)
				}
				if i == 0 {
					var r struct{ ID string }
					if json.Unmarshal(w.Body.Bytes(), &r) != nil || !regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").MatchString(r.ID) {
						t.Fatal("invalid folder UUID")
					}
					id = r.ID
				}
				if strings.ReplaceAll(w.Body.String(), id, "@folder@") != c.Response {
					t.Fatalf("%s response %s; want %s", c.Route, w.Body, c.Response)
				}
				disk, e := os.ReadFile(idx)
				if e != nil || strings.ReplaceAll(string(disk), id, "@folder@") != c.Disk {
					t.Fatalf("%s disk differs: %v", c.Route, e)
				}
				if b, e := os.ReadFile(pic); e != nil || !bytes.Equal(b, png) {
					t.Fatal("image changed", e)
				}
			}
		})
	}
}
