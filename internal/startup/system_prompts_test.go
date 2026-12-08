package startup

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"
)

type systemPromptMigrationOracle struct {
	SchemaVersion int `json:"schemaVersion"`
	Baseline      struct {
		Version string `json:"version"`
		Commit  string `json:"commit"`
	} `json:"baseline"`
	Scenarios map[string]struct {
		Inputs map[string]string    `json:"inputs"`
		Tree   []migrationTreeEntry `json:"tree"`
	} `json:"scenarios"`
}

type migrationTreeEntry struct {
	Path          string `json:"path"`
	Type          string `json:"type"`
	Bytes         int    `json:"bytes,omitempty"`
	SHA256        string `json:"sha256,omitempty"`
	OwnerWritable *bool  `json:"ownerWritable,omitempty"`
}

func TestMigrateSystemPromptsMatchesPinnedNode(t *testing.T) {
	for _, pin := range []struct{ version, commit, file string }{
		{"1.19.0", "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "sillytavern-1.19.0-system-prompt-migration.json"},
		{"1.19.1", "82b64a45c34facbc98ff4b9f33c067d3ccab6a17", "1.19.1/system-prompt-migration.json"},
	} {
		t.Run(pin.version, func(t *testing.T) { replaySystemPromptMigration(t, pin.version, pin.commit, pin.file) })
	}
}
func replaySystemPromptMigration(t *testing.T, version, commit, file string) {
	t.Helper()
	body, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", file))
	if err != nil {
		t.Fatal(err)
	}
	var fixture systemPromptMigrationOracle
	if err := json.Unmarshal(body, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.SchemaVersion != 1 || fixture.Baseline.Commit != commit || fixture.Baseline.Version != version {
		t.Fatalf("unexpected system-prompt migration oracle baseline: %#v", fixture.Baseline)
	}
	if len(fixture.Scenarios) != 2 {
		t.Fatalf("oracle has %d scenarios, want fresh and legacy", len(fixture.Scenarios))
	}

	for _, scenarioName := range []string{"fresh", "legacy"} {
		scenario := fixture.Scenarios[scenarioName]
		t.Run(scenarioName, func(t *testing.T) {
			dataRoot := filepath.Join(t.TempDir(), "data")
			handles, err := InitializeUserStorage(dataRoot)
			if err != nil {
				t.Fatal(err)
			}
			directories, err := EnsureDirectories(t.TempDir(), dataRoot, handles)
			if err != nil {
				t.Fatal(err)
			}
			for relative, content := range scenario.Inputs {
				target := filepath.Join(dataRoot, defaultHandle, filepath.FromSlash(relative))
				if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(target, []byte(content), 0o600); err != nil {
					t.Fatal(err)
				}
			}

			migrationErrors, err := MigrateSystemPrompts(dataRoot, directories)
			if err != nil {
				t.Fatal(err)
			}
			if len(migrationErrors) != 0 {
				t.Fatalf("system-prompt migration errors: %v", migrationErrors)
			}
			got := snapshotSystemPromptMigrationTree(t, dataRoot)
			if !reflect.DeepEqual(got, scenario.Tree) {
				gotJSON, _ := json.MarshalIndent(got, "", "  ")
				wantJSON, _ := json.MarshalIndent(scenario.Tree, "", "  ")
				t.Fatalf("filesystem differs from pinned Node migration:\n got: %s\nwant: %s", gotJSON, wantJSON)
			}

			// The pinned marker makes subsequent startup passes leave the result untouched.
			if migrationErrors, err := MigrateSystemPrompts(dataRoot, directories); err != nil || len(migrationErrors) != 0 {
				t.Fatalf("second migration returned errors %v, %v", migrationErrors, err)
			}
			if second := snapshotSystemPromptMigrationTree(t, dataRoot); !reflect.DeepEqual(second, scenario.Tree) {
				t.Fatal("second migration changed files after writing the .migrated marker")
			}
		})
	}
}

func snapshotSystemPromptMigrationTree(t *testing.T, dataRoot string) []migrationTreeEntry {
	t.Helper()
	var entries []migrationTreeEntry
	for _, relativeRoot := range []string{
		filepath.Join(defaultHandle, "instruct"),
		filepath.Join(defaultHandle, "sysprompt"),
		filepath.Join(defaultHandle, "backups", "_sysprompt"),
	} {
		root := filepath.Join(dataRoot, relativeRoot)
		err := filepath.WalkDir(root, func(current string, entry os.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			relative, err := filepath.Rel(dataRoot, current)
			if err != nil {
				return err
			}
			observation := migrationTreeEntry{Path: filepath.ToSlash(relative)}
			if entry.IsDir() {
				observation.Type = "directory"
			} else {
				info, err := entry.Info()
				if err != nil {
					return err
				}
				if !info.Mode().IsRegular() {
					return os.ErrInvalid
				}
				body, err := os.ReadFile(current)
				if err != nil {
					return err
				}
				digest := sha256.Sum256(body)
				observation.Type = "file"
				observation.Bytes = len(body)
				observation.SHA256 = hex.EncodeToString(digest[:])
			}
			entries = append(entries, observation)
			return nil
		})
		if err != nil {
			t.Fatalf("snapshot %s: %v", relativeRoot, err)
		}
	}
	sort.Slice(entries, func(left, right int) bool { return entries[left].Path < entries[right].Path })
	return entries
}
