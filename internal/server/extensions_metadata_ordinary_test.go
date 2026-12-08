package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestOrdinaryLocalExtensionMetadata(t *testing.T) {
	type reply struct {
		Status            int
		ContentType, Body string
	}
	type list struct {
		Status      int
		ContentType string
		Matches     []extensionsDiscoveryEntry
	}
	type pref struct {
		Request string
		Save    reply
		Read    struct {
			Status             int
			ContentType        string
			DisabledExtensions []string
		}
		Discovery list
	}
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion  int
				Baseline       struct{ Version, Commit string }
				ID, Manifest   string
				Before, Found  list
				StaticManifest reply
				Off, On        pref
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "extension-metadata.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || f.ID != "third-party/local-metadata" {
				t.Fatal("unexpected metadata oracle")
			}
			data, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, data, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data, CookieSecret: "extension-metadata-cookie-secret"})
			session := httptest.NewRecorder()
			handler.ServeHTTP(session, httptest.NewRequest(http.MethodGet, "/csrf-token", nil))
			var csrf struct{ Token string }
			if err := json.Unmarshal(session.Body.Bytes(), &csrf); err != nil || session.Code != 200 || csrf.Token == "" {
				t.Fatal("failed to establish session")
			}
			call := func(route, body string) reply {
				t.Helper()
				method := http.MethodGet
				if body != "" {
					method = http.MethodPost
				}
				req := httptest.NewRequest(method, route, strings.NewReader(body))
				req.Header.Set("X-CSRF-Token", csrf.Token)
				for _, c := range session.Result().Cookies() {
					req.AddCookie(c)
				}
				if method == http.MethodPost {
					req.Header.Set("Content-Type", "application/json")
				}
				r := httptest.NewRecorder()
				handler.ServeHTTP(r, req)
				return reply{r.Code, r.Header().Get("Content-Type"), r.Body.String()}
			}
			discover := func(want list) {
				t.Helper()
				r := call("/api/extensions/discover", "")
				var entries []extensionsDiscoveryEntry
				if err := json.Unmarshal([]byte(r.Body), &entries); err != nil {
					t.Fatal(err)
				}
				matches := []extensionsDiscoveryEntry{}
				for _, e := range entries {
					if e.Name == f.ID {
						matches = append(matches, e)
					}
				}
				if got := (list{r.Status, r.ContentType, matches}); !reflect.DeepEqual(got, want) {
					t.Fatalf("discovery %+v vs %+v", got, want)
				}
			}
			discover(f.Before)
			dir := filepath.Join(data, "default-user", "extensions", "local-metadata")
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(f.Manifest), 0600); err != nil {
				t.Fatal(err)
			}
			discover(f.Found)
			if got := call("/scripts/extensions/"+f.ID+"/manifest.json", ""); got != f.StaticManifest {
				t.Fatalf("static manifest: %+v vs %+v", got, f.StaticManifest)
			}
			for _, step := range []pref{f.Off, f.On} {
				if got := call("/api/settings/save", step.Request); got != step.Save {
					t.Fatalf("settings save: %+v vs %+v", got, step.Save)
				}
				got := call("/api/settings/get", "{}")
				var out struct{ Settings string }
				var v struct {
					ExtensionSettings struct{ DisabledExtensions []string } `json:"extension_settings"`
				}
				if err := json.Unmarshal([]byte(got.Body), &out); err != nil {
					t.Fatal(err)
				}
				if err := json.Unmarshal([]byte(out.Settings), &v); err != nil {
					t.Fatal(err)
				}
				if got.Status != step.Read.Status || got.ContentType != step.Read.ContentType || !reflect.DeepEqual(v.ExtensionSettings.DisabledExtensions, step.Read.DisabledExtensions) {
					t.Fatal("stored disabledExtensions differs from stock")
				}
				discover(step.Discovery)
			}
		})
	}
}
