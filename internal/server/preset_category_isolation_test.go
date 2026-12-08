package server

import (
	"bytes"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSameNamedPresetsStayInTheirStockCategories(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Name     string
				Tape     []struct {
					Route  string
					Body   json.RawMessage
					Result struct {
						Kind   string
						Status int
						Value  map[string]string
					}
					Files map[string]*string
				}
			}
			data, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "preset-category-isolation.json"))
			if err != nil {
				t.Fatal(err)
			}
			if json.Unmarshal(data, &f) != nil || f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Tape) != 5 || f.Name != "Evening 夜" {
				t.Fatal("unexpected evidence")
			}
			root := t.TempDir()
			h, cookie, token := a19PinAuthenticatedHandler(t, root)
			dirs, err := startup.DirectoriesForUser(root, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			categories := []string{"instruct", "sysprompt"}
			for _, kind := range categories {
				if err = os.MkdirAll(dirs[kind], 0700); err != nil {
					t.Fatal(err)
				}
			}
			for i, step := range f.Tape {
				if step.Route != []string{"save", "save", "save", "delete", "delete"}[i] || len(step.Files) != 2 {
					t.Fatal("unexpected tape")
				}
				req := httptest.NewRequest("POST", "/api/presets/"+step.Route, bytes.NewReader(step.Body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Cookie", cookie)
				req.Header.Set("X-CSRF-Token", token)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if step.Route == "save" {
					var got map[string]string
					if step.Result.Kind != "json" || w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, step.Result.Value) {
						t.Fatalf("save %d: %d %s", i, w.Code, w.Body.Bytes())
					}
				} else if step.Result.Kind != "status" || w.Code != step.Result.Status {
					t.Fatalf("delete %d: %d", i, w.Code)
				}
				for _, kind := range categories {
					want, ok := step.Files[kind]
					if !ok {
						t.Fatal("missing category state")
					}
					entries, err := os.ReadDir(dirs[kind])
					if err != nil {
						t.Fatal(err)
					}
					if want == nil {
						if len(entries) != 0 {
							t.Fatalf("step %d: %s unexpected file", i, kind)
						}
						continue
					}
					if len(entries) != 1 || entries[0].Name() != f.Name+".json" {
						t.Fatalf("step %d: %s unexpected listing %v", i, kind, entries)
					}
					got, err := os.ReadFile(filepath.Join(dirs[kind], entries[0].Name()))
					if err != nil || string(got) != *want {
						t.Fatalf("step %d: %s content differs", i, kind)
					}
				}
			}
		})
	}
}
