package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestBackgroundRenameConflictAndRetrySurviveReopen(t *testing.T) {
	type state struct {
		Files, Thumbs map[string]string
		Metadata      any
	}
	for v, p := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Files    map[string]string
				Seed     json.RawMessage
				Before   state
				Steps    []struct {
					Body   map[string]string
					Status int
					State  state
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "background-rename-conflict.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != v || f.Baseline.Commit != p || len(f.Files) != 2 || len(f.Steps) != 3 {
				t.Fatal("unexpected inventory")
			}
			root, install := t.TempDir(), t.TempDir()
			if _, err := startup.EnsureDirectories(install, root, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			data := filepath.Join(root, "default-user")
			backgrounds := filepath.Join(data, "backgrounds")
			thumbs := filepath.Join(data, "thumbnails", "bg")
			index := filepath.Join(data, "image-metadata.json")
			for _, dir := range []string{backgrounds, thumbs} {
				for name, encoded := range f.Files {
					if name != "Garden.png" && name != "Meadow.png" {
						t.Fatal("unexpected seed")
					}
					b, err := base64.StdEncoding.DecodeString(encoded)
					if err != nil {
						t.Fatal(err)
					}
					if err = os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
						t.Fatal(err)
					}
				}
			}
			if err = os.WriteFile(index, f.Seed, 0600); err != nil {
				t.Fatal(err)
			}
			sums := func(dir string) map[string]string {
				t.Helper()
				m := map[string]string{}
				entries, err := os.ReadDir(dir)
				if err != nil {
					t.Fatal(err)
				}
				for _, e := range entries {
					body, err := os.ReadFile(filepath.Join(dir, e.Name()))
					if err != nil {
						t.Fatal(err)
					}
					s := sha256.Sum256(body)
					m[e.Name()] = hex.EncodeToString(s[:])
				}
				return m
			}
			check := func(want state) {
				t.Helper()
				got := state{Files: sums(backgrounds), Thumbs: sums(thumbs)}
				b, err := os.ReadFile(index)
				if err != nil {
					t.Fatal(err)
				}
				if err = json.Unmarshal(b, &got.Metadata); err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("disk state: got %#v, want %#v", got, want)
				}
			}
			check(f.Before)
			for i, s := range f.Steps {
				if s.Body["old_bg"] != "Garden.png" || s.Body["new_bg"] != []string{"Meadow.png", "Evening.png", "Evening.png"}[i] || s.Status != []int{400, 200, 400}[i] {
					t.Fatal("unexpected scenario")
				}
				h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: root, DisableCSRF: true})
				b, err := json.Marshal(s.Body)
				if err != nil {
					t.Fatal(err)
				}
				r := postSecretsRoute(t, h, "/api/backgrounds/rename", string(b))
				if r.Code != s.Status || (i == 1 && r.Body.String() != "ok") {
					t.Fatalf("step %d: %d %q", i, r.Code, r.Body.String())
				}
				check(s.State)
			}
		})
	}
}
