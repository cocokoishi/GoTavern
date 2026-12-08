package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestOrdinarySpriteDeletionSurvivesHandlerReopen(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Seeds    [][2]string
				Before   map[string]string
				Steps    []struct {
					Body   map[string]string
					Status int
					Tree   map[string]string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "sprites-delete-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Seeds) != 6 || len(f.Steps) != 4 {
				t.Fatal("wrong evidence inventory")
			}
			root := t.TempDir()
			h, cookie, csrf := a19PinAuthenticatedHandler(t, root)
			dirs, err := startup.DirectoriesForUser(root, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			chars := dirs["characters"]
			for i, seed := range f.Seeds {
				if seed[0] != []string{"Aster/Joy.png", "Aster/Joy.gif", "Aster/Joy-1.png", "Aster/Winter/Joy.gif", "Aster/Winter/Snow.png", "Birch/Joy.png"}[i] {
					t.Fatal("unexpected seed")
				}
				file := filepath.Join(chars, filepath.FromSlash(seed[0]))
				if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
					t.Fatal(err)
				}
				content, err := base64.StdEncoding.DecodeString(seed[1])
				if err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(file, content, 0600); err != nil {
					t.Fatal(err)
				}
			}
			check := func(want map[string]string) {
				t.Helper()
				got := map[string]string{}
				err := filepath.WalkDir(chars, func(p string, d fs.DirEntry, err error) error {
					if err != nil {
						return err
					}
					if p == chars {
						return nil
					}
					rel, err := filepath.Rel(chars, p)
					if err != nil {
						return err
					}
					k := filepath.ToSlash(rel)
					if d.IsDir() {
						got[k] = "directory"
						return nil
					}
					data, err := os.ReadFile(p)
					if err != nil {
						return err
					}
					sum := sha256.Sum256(data)
					got[k] = hex.EncodeToString(sum[:])
					return nil
				})
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("tree mismatch: got %v want %v", got, want)
				}
			}
			check(f.Before)
			requests := []map[string]string{{"name": "Aster", "label": "Joy"}, {"name": "Aster", "label": "Joy"}, {"name": "Aster/Winter", "label": "Snow", "spriteName": "Joy"}, {"name": "Aster/Winter", "label": "Snow"}}
			for i, step := range f.Steps {
				if !reflect.DeepEqual(step.Body, requests[i]) || step.Status != 200 {
					t.Fatalf("unexpected step %d", i)
				}
				if i == 2 {
					h, cookie, csrf = a19PinAuthenticatedHandler(t, root)
					check(f.Steps[i-1].Tree)
				}
				body, err := json.Marshal(step.Body)
				if err != nil {
					t.Fatal(err)
				}
				req := httptest.NewRequest("POST", "/api/sprites/delete", bytes.NewReader(body))
				req.Header.Set("Cookie", cookie)
				req.Header.Set("X-CSRF-Token", csrf)
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if w.Code != step.Status {
					t.Fatalf("step %d: status %d body %s", i, w.Code, w.Body.String())
				}
				check(step.Tree)
			}
		})
	}
}
