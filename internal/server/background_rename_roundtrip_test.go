package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestBackgroundCoverSurvivesRenameAndRenameBack(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion int
				Baseline      struct{ Version, Commit string }
				PNG           string
				Seed          json.RawMessage
				Steps         []struct {
					Request struct {
						Old string `json:"old_bg"`
						New string `json:"new_bg"`
					}
					Response          string
					Folders, Metadata any
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "background-rename-roundtrip.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Steps) != 2 {
				t.Fatal("unexpected rename oracle")
			}
			root, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, root, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			data := filepath.Join(root, "default-user")
			dir := filepath.Join(data, "backgrounds")
			img, err := base64.StdEncoding.DecodeString(f.PNG)
			if err != nil {
				t.Fatal(err)
			}
			index := filepath.Join(data, "image-metadata.json")
			if err := os.WriteFile(index, f.Seed, 0600); err != nil {
				t.Fatal(err)
			}
			for _, name := range []string{"Forest.png", "Meadow.png"} {
				if err := os.WriteFile(filepath.Join(dir, name), img, 0600); err != nil {
					t.Fatal(err)
				}
			}
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: root, DisableCSRF: true})
			checkJSON := func(raw []byte, want any) {
				t.Helper()
				var got any
				if err := json.Unmarshal(raw, &got); err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("got %+v; stock %+v", got, want)
				}
			}
			for i, step := range f.Steps {
				names := []string{"Forest.png", "Forest2.png", "Forest.png"}
				if step.Request.Old != names[i] || step.Request.New != names[i+1] {
					t.Fatal("unexpected rename inputs")
				}
				request, err := json.Marshal(step.Request)
				if err != nil {
					t.Fatal(err)
				}
				r := postSecretsRoute(t, h, "/api/backgrounds/rename", string(request))
				if r.Code != http.StatusOK || r.Body.String() != step.Response {
					t.Fatalf("rename: %d %q", r.Code, r.Body.String())
				}
				if _, err := os.Stat(filepath.Join(dir, step.Request.Old)); !os.IsNotExist(err) {
					t.Fatalf("old file still present: %v", err)
				}
				for _, name := range []string{step.Request.New, "Meadow.png"} {
					raw, err := os.ReadFile(filepath.Join(dir, name))
					if err != nil || !bytes.Equal(raw, img) {
						t.Fatalf("image bytes: %s %v", name, err)
					}
				}
				r = postSecretsRoute(t, h, "/api/backgrounds/folders", "{}")
				if r.Code != http.StatusOK {
					t.Fatalf("folders HTTP %d", r.Code)
				}
				checkJSON(r.Body.Bytes(), step.Folders)
				raw, err := os.ReadFile(index)
				if err != nil {
					t.Fatal(err)
				}
				checkJSON(raw, step.Metadata)
			}
		})
	}
}
