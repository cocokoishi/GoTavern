package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"io/fs"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"
	"time"
)

func TestOrdinaryExpressionsSpriteListMatchesStock(t *testing.T) {
	for v, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Time     int64
				Seeds    [][2]string
				Cases    []struct {
					Name string
					Rows []map[string]string
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "sprites-list-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if json.Unmarshal(b, &f) != nil || f.Baseline.Version != v || f.Baseline.Commit != pin || f.Time != 1700000000 || len(f.Seeds) != 4 || len(f.Cases) != 5 {
				t.Fatal("wrong evidence inventory")
			}
			root := t.TempDir()
			h, cookie, _ := a19PinAuthenticatedHandler(t, root)
			dirs, err := startup.DirectoriesForUser(root, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			chars := dirs["characters"]
			if err = os.MkdirAll(filepath.Join(chars, "Quiet"), 0700); err != nil {
				t.Fatal(err)
			}
			for i, seed := range f.Seeds {
				if seed[0] != []string{"Aster/Joy-1.png", "Aster/calm.soft.gif", "Aster/notes.txt", "Aster/Winter/SURPRISE.png"}[i] {
					t.Fatal("unexpected seed")
				}
				filename := filepath.Join(chars, filepath.FromSlash(seed[0]))
				if err = os.MkdirAll(filepath.Dir(filename), 0700); err != nil {
					t.Fatal(err)
				}
				content, err := base64.StdEncoding.DecodeString(seed[1])
				if err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(filename, content, 0600); err != nil {
					t.Fatal(err)
				}
				stamp := time.Unix(f.Time, 0)
				if err = os.Chtimes(filename, stamp, stamp); err != nil {
					t.Fatal(err)
				}
			}
			snapshot := func() map[string]string {
				t.Helper()
				m := map[string]string{}
				err := filepath.WalkDir(chars, func(path string, d fs.DirEntry, err error) error {
					if err != nil {
						return err
					}
					if d.IsDir() {
						m[path] = "dir"
						return nil
					}
					info, err := d.Info()
					if err != nil {
						return err
					}
					b, err := os.ReadFile(path)
					m[path] = info.ModTime().UTC().Format(time.RFC3339Nano) + ":" + base64.StdEncoding.EncodeToString(b)
					return err
				})
				if err != nil {
					t.Fatal(err)
				}
				return m
			}
			before := snapshot()
			for i, c := range f.Cases {
				if c.Name != []string{"Aster", "Aster/Winter", "Quiet", "Absent", "Aster"}[i] {
					t.Fatal("unexpected request")
				}
				req := httptest.NewRequest("GET", "/api/sprites/get?name="+url.QueryEscape(c.Name), nil)
				req.Header.Set("Cookie", cookie)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				var rows []map[string]string
				if w.Code != 200 || !bytes.HasPrefix(bytes.TrimSpace(w.Body.Bytes()), []byte("[")) || json.Unmarshal(w.Body.Bytes(), &rows) != nil {
					t.Fatalf("%s: status %d body %s", c.Name, w.Code, w.Body.Bytes())
				}
				sort.Slice(rows, func(i, j int) bool { return rows[i]["path"] < rows[j]["path"] })
				if !reflect.DeepEqual(rows, c.Rows) {
					t.Fatalf("%s: got %v want %v", c.Name, rows, c.Rows)
				}
				if !reflect.DeepEqual(before, snapshot()) {
					t.Fatalf("%s changed the character tree", c.Name)
				}
			}
		})
	}
}
