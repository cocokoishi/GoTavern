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

func TestSettingsRoundTripStockRouter(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var fixture struct {
				Baseline struct{ Version, Commit string }
				Seed     string
				Steps    []struct {
					Phase, Route, Request, ContentType, Disk string
					Status                                   int
					Observed                                 any
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "settings-roundtrip.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &fixture); err != nil {
				t.Fatal(err)
			}
			if fixture.Baseline.Version != version || fixture.Baseline.Commit != commit || len(fixture.Steps) != 6 {
				t.Fatal("wrong baseline or incomplete settings recording")
			}
			data, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, data, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			dirs, err := startup.DirectoriesForUser(data, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			settings := filepath.Join(dirs["root"], "settings.json")
			if err := os.WriteFile(settings, []byte(fixture.Seed), 0600); err != nil {
				t.Fatal(err)
			}
			opts := HTTPHandlerOptions{InstallRoot: install, DataRoot: data, DisableCSRF: true}
			var handler http.Handler
			for i, step := range fixture.Steps {
				phase := "write"
				if i >= 3 {
					phase = "reopen"
				}
				route := "/api/settings/get"
				if i%3 == 1 {
					route = "/api/settings/save"
				}
				if step.Route != route || step.Phase != phase {
					t.Fatalf("unexpected step %d: %s %s", i, step.Phase, step.Route)
				}
				if i%3 == 0 {
					handler = NewHTTPHandlerWithOptions(opts)
				}
				req := httptest.NewRequest(http.MethodPost, route, strings.NewReader(step.Request))
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, req)
				if w.Code != step.Status || w.Header().Get("Content-Type") != step.ContentType {
					t.Fatalf("%d status/type: %d %s", i, w.Code, w.Header().Get("Content-Type"))
				}
				var payload map[string]any
				if err = json.Unmarshal(w.Body.Bytes(), &payload); err != nil {
					t.Fatal(err)
				}
				var got any = payload
				if route == "/api/settings/get" {
					got = payload["settings"]
				}
				if !reflect.DeepEqual(got, step.Observed) {
					t.Fatalf("%d %s: got %#v, want %#v", i, route, got, step.Observed)
				}
				disk, err := os.ReadFile(settings)
				if err != nil {
					t.Fatal(err)
				}
				if string(disk) != step.Disk {
					t.Fatalf("%d %s: settings.json differs from the stock bytes", i, route)
				}
			}
		})
	}
}
