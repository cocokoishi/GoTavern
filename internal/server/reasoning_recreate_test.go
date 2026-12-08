package server

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// Check catalog invalidation after each ordinary write and after a cold reopen.
func TestReasoningPresetDeleteThenRecreate(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Name     string
				Tape     []struct {
					Route  string
					Body   json.RawMessage
					Reply  *string
					Listed []map[string]string
					Bytes  *string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "reasoning-recreate.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil || f.Baseline.Version != version || f.Baseline.Commit != commit || f.Name != "Quiet reasoning 夜" || len(f.Tape) != 4 {
				t.Fatal("invalid stock capture", err)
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
				r := httptest.NewRequest("POST", route, bytes.NewReader(body))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Cookie", cookie)
				r.Header.Set("X-CSRF-Token", token)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, r)
				if w.Code != 200 {
					t.Fatalf("%s: %d", route, w.Code)
				}
				return w.Body.Bytes()
			}
			for i, s := range f.Tape {
				if s.Route != []string{"before", "save", "delete", "save"}[i] {
					t.Fatal("wrong fixture operation")
				}
				if i != 0 {
					got := post("/api/presets/"+s.Route, s.Body)
					if s.Reply == nil || string(got) != *s.Reply {
						t.Fatalf("%s: got %q want %v", s.Route, got, s.Reply)
					}
				}
				for j := 0; j < 2; j++ {
					if j == 1 {
						h, cookie, token = a19PinAuthenticatedHandler(t, root)
					}
					var catalog struct{ Reasoning []map[string]string }
					if err = json.Unmarshal(post("/api/settings/get", []byte("{}")), &catalog); err != nil || catalog.Reasoning == nil {
						t.Fatalf("catalog: %v", err)
					}
					matches := []map[string]string{}
					for _, entry := range catalog.Reasoning {
						if entry["name"] == f.Name {
							matches = append(matches, entry)
						}
					}
					if !reflect.DeepEqual(matches, s.Listed) {
						t.Fatalf("step %d reopen %d matches %v want %v", i, j, matches, s.Listed)
					}
				}
				disk, err := os.ReadFile(filepath.Join(user, "reasoning", f.Name+".json"))
				if s.Bytes == nil {
					if !os.IsNotExist(err) {
						t.Fatalf("step %d expected absence, got %v", i, err)
					}
				} else if err != nil || string(disk) != *s.Bytes {
					t.Fatalf("step %d durable bytes differ: %v", i, err)
				}
			}
		})
	}
}
