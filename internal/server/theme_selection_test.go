package server

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// Theme selection lives in settings, independent of catalog files. Both must
// survive reopening the handler after a switch or deleting an unselected theme.
func TestStockThemeSelectionPersists(t *testing.T) {
	for ver, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(ver, func(t *testing.T) {
			type theme struct {
				Name string
				Blur int `json:"blur_strength"`
			}
			var f struct {
				Baseline struct{ Version, Commit string }
				Steps    []struct {
					Route, Reply, Settings string
					Body                   json.RawMessage
					Themes                 []theme
					Disk                   map[string]*string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", ver, "theme-selection.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil || f.Baseline.Commit != pin || f.Baseline.Version != ver || len(f.Steps) != 6 {
				t.Fatalf("invalid fixture: %v", err)
			}
			root, install := t.TempDir(), t.TempDir()
			if _, err = startup.EnsureDirectories(install, root, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			user := filepath.Join(root, "default-user")
			if err = os.WriteFile(filepath.Join(user, "settings.json"), []byte("{}"), 0600); err != nil {
				t.Fatal(err)
			}
			h, cookie, token := a19PinAuthenticatedHandler(t, root)
			post := func(route string, body []byte) []byte {
				t.Helper()
				r := httptest.NewRequest("POST", "/api/"+route, bytes.NewReader(body))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Cookie", cookie)
				r.Header.Set("X-CSRF-Token", token)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, r)
				if w.Code != 200 {
					t.Fatalf("%s returned %d", route, w.Code)
				}
				return w.Body.Bytes()
			}
			for i, s := range f.Steps {
				if s.Route != []string{"themes/save", "themes/save", "settings/save", "settings/save", "themes/delete", "settings/save"}[i] {
					t.Fatal("unexpected stock operation")
				}
				if got := string(post(s.Route, s.Body)); got != s.Reply {
					t.Fatalf("step %d reply %q want %q", i, got, s.Reply)
				}
				for j := 0; j < 2; j++ {
					if j == 1 {
						h, cookie, token = a19PinAuthenticatedHandler(t, root)
					}
					var get struct {
						Settings string
						Themes   []theme
					}
					if err = json.Unmarshal(post("settings/get", []byte("{}")), &get); err != nil {
						t.Fatal(err)
					}
					listed := []theme{}
					for _, v := range get.Themes {
						if v.Name == "Tea Paper" || v.Name == "Quiet Night" {
							listed = append(listed, v)
						}
					}
					sort.Slice(listed, func(i, j int) bool { return listed[i].Name < listed[j].Name })
					if !reflect.DeepEqual(listed, s.Themes) || get.Settings != s.Settings {
						t.Fatalf("step %d reopen=%d got themes=%+v settings=%q want %+v %q", i, j, listed, get.Settings, s.Themes, s.Settings)
					}
				}
				if disk, err := os.ReadFile(filepath.Join(user, "settings.json")); err != nil || string(disk) != s.Settings {
					t.Fatalf("step %d settings disk mismatch", i)
				}
				for _, name := range []string{"Tea Paper", "Quiet Night"} {
					want, ok := s.Disk[name]
					if !ok {
						t.Fatal("missing file observation")
					}
					got, err := os.ReadFile(filepath.Join(user, "themes", name+".json"))
					if want == nil {
						if !os.IsNotExist(err) {
							t.Fatalf("step %d expected missing %s: %v", i, name, err)
						}
					} else if err != nil || string(got) != *want {
						t.Fatalf("step %d %s disk mismatch", i, name)
					}
				}
			}
		})
	}
}
