package server

import (
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPresetSaveWithOptionalTerminalSlash(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var tape struct {
				Baseline struct{ Version, Commit string }
				Cases    []struct {
					URL, Saved     string
					Body, Response json.RawMessage
				}
			}
			raw, e := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "preset-save-slash.json"))
			if e != nil {
				t.Fatal(e)
			}
			if e = json.Unmarshal(raw, &tape); e != nil || tape.Baseline.Commit != commit || tape.Baseline.Version != version || len(tape.Cases) != 2 {
				t.Fatal("bad stock fixture", e)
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

			file := filepath.Join(user, "context", "Evening Walk.json")
			for i, c := range tape.Cases {
				if c.URL != []string{"/save", "/save/"}[i] {
					t.Fatal("bad route fixture")
				}
				route := "/api/presets" + c.URL
				// A normal request without a session or CSRF token must not save anything.
				r := httptest.NewRequest("POST", route, strings.NewReader(string(c.Body)))
				r.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, r)
				if w.Code != 403 {
					t.Fatalf("missing token %s got %d", route, w.Code)
				}
				if i == 0 {
					if _, e := os.Stat(file); !os.IsNotExist(e) {
						t.Fatal("file created without token")
					}
				} else {
					disk, e := os.ReadFile(file)
					if e != nil || string(disk) != tape.Cases[0].Saved {
						t.Fatal("file changed without token")
					}
				}
				got := post(route, string(c.Body))
				if got.Status != 200 {
					t.Fatalf("%s: %d", route, got.Status)
				}
				var actual, expected struct{ Name string }
				if json.Unmarshal([]byte(got.Body), &actual) != nil || json.Unmarshal(c.Response, &expected) != nil || expected.Name != "Evening Walk" || actual != expected {
					t.Fatalf("%s reply %s", route, got.Body)
				}
				disk, e := os.ReadFile(file)
				if e != nil || string(disk) != c.Saved {
					t.Fatal("disk differs", e)
				}
			}
		})
	}
}
