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

type layoutOrdinaryCatalog struct {
	Status      int
	ContentType string
	Matches     []map[string]any
}
type layoutOrdinaryReply struct {
	Status            int
	ContentType, Body string
}

type layoutDisk struct {
	UTF8, SHA256 string
	Bytes        int
}

func TestOrdinaryMovingUISaveReopen(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var tape struct {
				SchemaVersion            int
				Baseline                 struct{ Version, Commit string }
				Name                     string
				Requests                 struct{ Create, Update string }
				Before, Listed, Reopened layoutOrdinaryCatalog
				Saved, Changed           layoutOrdinaryReply
				InitialDisk, UpdatedDisk layoutDisk
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "moving-ui-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &tape); err != nil {
				t.Fatal(err)
			}
			if tape.SchemaVersion != 1 || tape.Baseline.Version != version || tape.Baseline.Commit != commit || tape.Name != "Reading Layout" {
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
			options := HTTPHandlerOptions{InstallRoot: install, DataRoot: data, CookieSecret: "ordinary-movingui-synthetic-secret", AccountsEnabled: false}
			handler := NewHTTPHandlerWithOptions(options)
			newSession := func() func(string, string) layoutOrdinaryReply {
				t.Helper()
				r := httptest.NewRecorder()
				handler.ServeHTTP(r, httptest.NewRequest(http.MethodGet, "/csrf-token", nil))
				var session struct{ Token string }
				if err := json.Unmarshal(r.Body.Bytes(), &session); err != nil || r.Code != 200 || session.Token == "" {
					t.Fatal("failed to obtain ordinary session")
				}
				return func(route, body string) layoutOrdinaryReply {
					t.Helper()
					req := httptest.NewRequest(http.MethodPost, route, strings.NewReader(body))
					req.Header.Set("Content-Type", "application/json")
					req.Header.Set("X-CSRF-Token", session.Token)
					for _, cookie := range r.Result().Cookies() {
						req.AddCookie(cookie)
					}
					res := httptest.NewRecorder()
					handler.ServeHTTP(res, req)
					return layoutOrdinaryReply{res.Code, res.Header().Get("Content-Type"), res.Body.String()}
				}
			}
			post := newSession()
			checkList := func(want layoutOrdinaryCatalog) {
				t.Helper()
				r := post("/api/settings/get", "{}")
				var c struct {
					Entries []map[string]any `json:"movingUIPresets"`
				}
				if err := json.Unmarshal([]byte(r.Body), &c); err != nil || c.Entries == nil {
					t.Fatalf("invalid catalog: %d %v", r.Status, err)
				}
				matches := []map[string]any{}
				for _, e := range c.Entries {
					if e["name"] == tape.Name {
						matches = append(matches, e)
					}
				}
				got := layoutOrdinaryCatalog{r.Status, r.ContentType, matches}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("listed entry: got %+v; stock %+v", got, want)
				}
			}
			checkList(tape.Before)
			verifySave := func(request string, want layoutOrdinaryReply, disk layoutDisk) {
				t.Helper()
				if got := post("/api/moving-ui/save", request); got != want {
					t.Fatalf("save: %+v vs %+v", got, want)
				}
				saved, err := os.ReadFile(filepath.Join(user, "movingUI", tape.Name+".json"))
				if err != nil {
					t.Fatal(err)
				}
				if len(saved) != disk.Bytes || string(saved) != disk.UTF8 || fmt.Sprintf("%x", sha256.Sum256(saved)) != disk.SHA256 {
					t.Fatal("moving UI disk bytes differ from stock")
				}
			}
			verifySave(tape.Requests.Create, tape.Saved, tape.InitialDisk)
			checkList(tape.Listed)
			verifySave(tape.Requests.Update, tape.Changed, tape.UpdatedDisk)
			// A new Go handler and session must recover the same edited layout from the persisted file.
			handler = NewHTTPHandlerWithOptions(options)
			post = newSession()
			checkList(tape.Reopened)
		})
	}
}
