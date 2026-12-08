package server

import (
	"bytes"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestOrdinaryContextRestorePreviewAndApply(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion int
				Baseline      struct{ Version, Commit string }
				Ref           struct {
					APIID string `json:"apiId"`
					Name  string `json:"name"`
				}
				Custom, Save, Preview, Apply     json.RawMessage
				Edited, AfterPreview, AfterApply string
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "context-restore.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || f.Ref.APIID != "context" || f.Ref.Name != "Adventure" {
				t.Fatal("unexpected context restore fixture")
			}
			data, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, data, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data, DisableCSRF: true})
			send := func(route string, body any, want json.RawMessage) []byte {
				t.Helper()
				b, err := json.Marshal(body)
				if err != nil {
					t.Fatal(err)
				}
				r := postSecretsRoute(t, handler, "/api/presets/"+route, string(b))
				var compact bytes.Buffer
				if err := json.Compact(&compact, want); err != nil {
					t.Fatal(err)
				}
				if r.Code != http.StatusOK || !bytes.Equal(r.Body.Bytes(), compact.Bytes()) {
					t.Fatalf("%s response %d %q; stock JSON %q", route, r.Code, r.Body.String(), compact.String())
				}
				return r.Body.Bytes()
			}
			save := func(preset, want json.RawMessage) {
				t.Helper()
				send("save", map[string]any{"apiId": f.Ref.APIID, "name": f.Ref.Name, "preset": preset}, want)
			}
			disk := func(want string) {
				t.Helper()
				b, err := os.ReadFile(filepath.Join(data, "default-user", "context", "Adventure.json"))
				if err != nil || string(b) != want {
					t.Fatalf("saved context diverges from stock: %v", err)
				}
			}
			save(f.Custom, f.Save)
			disk(f.Edited)
			raw = send("restore", f.Ref, f.Preview)
			disk(f.AfterPreview)
			var restored struct {
				IsDefault bool
				Preset    json.RawMessage
			}
			if err := json.Unmarshal(raw, &restored); err != nil || !restored.IsDefault {
				t.Fatal("expected stock default preview")
			}
			save(restored.Preset, f.Apply)
			disk(f.AfterApply)
		})
	}
}
