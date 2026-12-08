package server

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

type ordinaryPresetCatalog struct {
	Status      int
	ContentType string
	Matches     []string
}
type ordinaryPresetReply struct {
	Status            int
	ContentType, Body string
}

func TestOrdinaryPresetLifecycle(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var tape struct {
				SchemaVersion                   int
				Baseline                        struct{ Version, Commit string }
				Name                            string
				Requests                        struct{ Save, Remove string }
				Before, Listed, Reopened, After ordinaryPresetCatalog
				Save, Remove                    ordinaryPresetReply
				Disk                            struct {
					UTF8, SHA256      string
					Bytes             int
					ExistsAfterDelete bool
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "presets-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &tape); err != nil {
				t.Fatal(err)
			}
			if tape.SchemaVersion != 1 || tape.Baseline.Version != version || tape.Baseline.Commit != commit || tape.Name != "Afternoon Tea" {
				t.Fatal("unexpected stock capture")
			}
			data, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, data, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			user := filepath.Join(data, "default-user")
			if err := os.WriteFile(filepath.Join(user, "settings.json"), []byte("{}"), 0600); err != nil {
				t.Fatal(err)
			}
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data, CookieSecret: "ordinary-preset-synthetic-secret", AccountsEnabled: false})
			newSession := func() func(string, string) ordinaryPresetReply {
				t.Helper()
				r := httptest.NewRecorder()
				handler.ServeHTTP(r, httptest.NewRequest(http.MethodGet, "/csrf-token", nil))
				var session struct{ Token string }
				if err := json.Unmarshal(r.Body.Bytes(), &session); err != nil || r.Code != 200 || session.Token == "" {
					t.Fatal("failed to obtain ordinary session")
				}
				return func(route, body string) ordinaryPresetReply {
					t.Helper()
					req := httptest.NewRequest(http.MethodPost, route, strings.NewReader(body))
					req.Header.Set("Content-Type", "application/json")
					req.Header.Set("X-CSRF-Token", session.Token)
					for _, cookie := range r.Result().Cookies() {
						req.AddCookie(cookie)
					}
					res := httptest.NewRecorder()
					handler.ServeHTTP(res, req)
					return ordinaryPresetReply{res.Code, res.Header().Get("Content-Type"), res.Body.String()}
				}
			}
			post := newSession()
			checkList := func(want ordinaryPresetCatalog) {
				t.Helper()
				r := post("/api/settings/get", "{}")
				var c struct {
					Names   []string `json:"openai_setting_names"`
					Entries []string `json:"openai_settings"`
				}
				if err := json.Unmarshal([]byte(r.Body), &c); err != nil || c.Names == nil || c.Entries == nil || len(c.Names) != len(c.Entries) {
					t.Fatalf("invalid catalog: %d %v", r.Status, err)
				}
				matches := []string{}
				for i, n := range c.Names {
					if n == tape.Name {
						matches = append(matches, c.Entries[i])
					}
				}
				got := ordinaryPresetCatalog{r.Status, r.ContentType, matches}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("listed entry: got %+v; stock %+v", got, want)
				}
			}
			checkList(tape.Before)
			if got := post("/api/presets/save", tape.Requests.Save); got != tape.Save {
				t.Fatalf("save: %+v vs %+v", got, tape.Save)
			}
			file := filepath.Join(user, "OpenAI Settings", tape.Name+".json")
			saved, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			if len(saved) != tape.Disk.Bytes || string(saved) != tape.Disk.UTF8 || fmt.Sprintf("%x", sha256.Sum256(saved)) != tape.Disk.SHA256 {
				t.Fatal("preset disk bytes differ from stock")
			}
			checkList(tape.Listed)
			post = newSession()
			checkList(tape.Reopened)
			if got := post("/api/presets/delete", tape.Requests.Remove); got != tape.Remove {
				t.Fatalf("delete: %+v vs %+v", got, tape.Remove)
			}
			checkList(tape.After)
			if _, err := os.Stat(file); !os.IsNotExist(err) || tape.Disk.ExistsAfterDelete {
				t.Fatalf("expected deleted preset file: %v", err)
			}
		})
	}
}
