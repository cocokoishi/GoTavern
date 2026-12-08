package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// Replay every stock HTTP response and final serialized files. Birthtimes and
// generated IDs are host-dependent, so validate their shape before substitution.
func TestOrdinaryGroupLifecycleMatchesStockRouters(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var fixture struct {
				Baseline struct{ Version, Commit string }
				Steps    []struct {
					Route, Request, ContentType string
					Status                      int
					Body                        any
				}
				Disk struct{ Group, Chat string }
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "group-lifecycle.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &fixture); err != nil {
				t.Fatal(err)
			}
			wantRoutes := []string{"/api/groups/create", "/api/groups/all", "/api/groups/edit", "/api/chats/group/save", "/api/chats/group/get", "/api/chats/group/save", "/api/chats/group/get", "/api/groups/all"}
			if fixture.Baseline.Version != version || fixture.Baseline.Commit != commit || len(fixture.Steps) != len(wantRoutes) {
				t.Fatal("incorrect recording or incomplete steps")
			}
			data, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, data, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			dirs, err := startup.DirectoriesForUser(data, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data, DisableCSRF: true})
			var id string
			for i, step := range fixture.Steps {
				if step.Route != wantRoutes[i] {
					t.Fatalf("wrong route at %d: %s", i, step.Route)
				}
				req := httptest.NewRequest(http.MethodPost, step.Route, strings.NewReader(strings.ReplaceAll(step.Request, "$GROUP", id)))
				req.Header.Set("Content-Type", "application/json")
				response := httptest.NewRecorder()
				handler.ServeHTTP(response, req)
				if response.Code != step.Status || response.Header().Get("Content-Type") != step.ContentType {
					t.Fatalf("%d %s: status %d, type %s; got %s", i, step.Route, response.Code, response.Header().Get("Content-Type"), response.Body)
				}
				if i == 0 {
					var created struct{ ID string }
					if err := json.Unmarshal(response.Body.Bytes(), &created); err != nil {
						t.Fatal(err)
					}
					id = created.ID
					if !regexp.MustCompile("^[0-9]{13}$").MatchString(id) {
						t.Fatalf("bad generated id: %q", id)
					}
				}
				var got any
				if err := json.Unmarshal([]byte(strings.ReplaceAll(response.Body.String(), `"`+id+`"`, `"$GROUP"`)), &got); err != nil {
					t.Fatal(err)
				}
				if step.Route == "/api/groups/all" {
					groups, ok := got.([]any)
					if !ok || len(groups) != 1 {
						t.Fatalf("want one group, got %v", got)
					}
					g := groups[0].(map[string]any)
					birth, ok := g["date_added"].(float64)
					if !ok || g["create_date"] != isoStringFromMilliseconds(birth) {
						t.Fatalf("inconsistent birthtime: %v", g)
					}
					g["date_added"] = "$BIRTH"
					g["create_date"] = "$BIRTH_ISO"
					if i == len(wantRoutes)-1 {
						v, ok := g["date_last_chat"].(float64)
						if !ok || v <= 0 {
							t.Fatalf("missing chat mtime: %v", g)
						}
						g["date_last_chat"] = "$MTIME"
					}
				}
				if !reflect.DeepEqual(got, step.Body) {
					t.Fatalf("%d %s\ngot %#v\nwant %#v", i, step.Route, got, step.Body)
				}
			}
			for filename, want := range map[string]string{filepath.Join(dirs["groups"], id+".json"): fixture.Disk.Group, filepath.Join(dirs["groupChats"], "evening.jsonl"): fixture.Disk.Chat} {
				b, err := os.ReadFile(filename)
				if err != nil {
					t.Fatal(err)
				}
				if got := strings.ReplaceAll(string(b), id, "$GROUP"); got != want {
					t.Fatalf("%s: serialized bytes differ\ngot %q\nwant %q", filename, got, want)
				}
			}
		})
	}
}
