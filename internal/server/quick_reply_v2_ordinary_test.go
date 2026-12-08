package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestQuickReplyV2SaveUnderNewName(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion int
				Baseline      struct{ Version, Commit string }
				Steps         []struct {
					Route  string
					Body   json.RawMessage
					Status int
					Files  map[string]*string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "quick-reply-v2.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Steps) != 4 {
				t.Fatal("incorrect v2 fixture")
			}
			root := t.TempDir()
			dir := filepath.Join(root, "default-user", "QuickReplies")
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			opts := HTTPHandlerOptions{InstallRoot: t.TempDir(), DataRoot: root, DisableCSRF: true}
			h := NewHTTPHandlerWithOptions(opts)
			for i, step := range f.Steps {
				if step.Route != []string{"save", "save", "save", "delete"}[i] || step.Status != http.StatusOK || len(step.Files) != 2 {
					t.Fatal("incomplete stock step")
				}
				var wire bytes.Buffer
				if err := json.Compact(&wire, step.Body); err != nil {
					t.Fatal(err)
				}
				r := postSecretsRoute(t, h, "/api/quick-replies/"+step.Route, wire.String())
				if r.Code != step.Status {
					t.Fatalf("%s: status %d vs stock %d", step.Route, r.Code, step.Status)
				}
				for _, name := range []string{"Greetings", "Daily Greetings"} {
					want, ok := step.Files[name]
					if !ok {
						t.Fatalf("missing stock file %s", name)
					}
					b, err := os.ReadFile(filepath.Join(dir, name+".json"))
					if want == nil {
						if !os.IsNotExist(err) {
							t.Fatalf("step %d: %s still present (%v)", i, name, err)
						}
						continue
					}
					if err != nil || string(b) != *want {
						t.Fatalf("step %d: %s differs from stock (%v)", i, name, err)
					}
				}
			}
		})
	}
}
