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

// The UI stores tags by ID, not display label. Two labels can temporarily be
// identical while the user renames the other. Reopen before every observation.
func TestStockCharacterTagRenamePersists(t *testing.T) {
	var f struct {
		Baseline struct{ Version, Commit string }
		Steps    []struct {
			Label, Reply, Stored string
			Body                 json.RawMessage
		}
		Reopened string
	}
	raw, err := os.ReadFile("../../tests/oracle/1.19.1/character-tag-rename.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || len(f.Steps) != 3 {
		t.Fatal("unexpected stock evidence")
	}
	root := t.TempDir()
	if _, err = startup.EnsureDirectories(t.TempDir(), root, []string{"default-user"}); err != nil {
		t.Fatal(err)
	}
	h, cookie, token := a19PinAuthenticatedHandler(t, root)
	post := func(route string, body []byte) []byte {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/settings/"+route, bytes.NewReader(body))
		req.Header.Set("Cookie", cookie)
		req.Header.Set("X-CSRF-Token", token)
		req.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		h.ServeHTTP(response, req)
		if response.Code != 200 {
			t.Fatalf("%s: %d: %s", route, response.Code, response.Body.String())
		}
		return response.Body.Bytes()
	}
	saved := func() string {
		t.Helper()
		var reply struct{ Settings string }
		if err := json.Unmarshal(post("get", []byte("{}")), &reply); err != nil {
			t.Fatal(err)
		}
		disk, err := os.ReadFile(filepath.Join(root, "default-user", "settings.json"))
		if err != nil {
			t.Fatal(err)
		}
		if reply.Settings != string(disk) {
			t.Fatal("settings/get differs from durable settings")
		}
		return reply.Settings
	}
	labels := [][]string{{"Tea", "Field Notes"}, {"Field Notes", "Field Notes"}, {"Field Notes", "旅のノート & 茶"}}
	for i, step := range f.Steps {
		if got := string(post("save", step.Body)); got != step.Reply {
			t.Fatalf("save %q: got %q, want %q", step.Label, got, step.Reply)
		}
		h, cookie, token = a19PinAuthenticatedHandler(t, root)
		got := saved()
		if got != step.Stored {
			t.Fatalf("%q: on-disk JSON differs from stock\n%s\nwant\n%s", step.Label, got, step.Stored)
		}
		var state struct {
			Tags []struct {
				ID, Name, Color string
				Folder          string `json:"folder_type"`
			}
			Membership map[string][]string `json:"tag_map"`
		}
		if err := json.Unmarshal([]byte(got), &state); err != nil {
			t.Fatal(err)
		}
		if len(state.Tags) != 2 || state.Tags[0].ID != "1051" || state.Tags[1].ID != "1052" || state.Tags[0].Name != labels[i][0] || state.Tags[1].Name != labels[i][1] || state.Tags[0].Folder != "CLOSED" || state.Tags[1].Folder != "OPEN" {
			t.Fatalf("crossed tag identities: %#v", state.Tags)
		}
		if !reflect.DeepEqual(state.Membership, map[string][]string{"Aya.png": {"1052", "1051"}, "Ren.png": {"1051"}, "Mina.png": {}}) {
			t.Fatalf("membership changed: %#v", state.Membership)
		}
	}
	if got := saved(); got != f.Reopened {
		t.Fatal("final state differs from stock process restart")
	}
}
