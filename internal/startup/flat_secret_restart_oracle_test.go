package startup

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestOrdinaryFlatSecretMigrationRestart(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "flat-secret-restart.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline struct{ Version, Commit string }
				Source   string
				Phases   []struct {
					Phase, NormalizedBytes string
					BackupCount            int
					BackupMatchesOriginal  bool
				}
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Phases) != 2 || !strings.Contains(f.Source, "NOT-A-CREDENTIAL") {
				t.Fatal("wrong fixture or baseline")
			}
			root := t.TempDir()
			backups := filepath.Join(root, "backups")
			if err := os.Mkdir(backups, 0700); err != nil {
				t.Fatal(err)
			}
			target := filepath.Join(root, "secrets.json")
			if err := os.WriteFile(target, []byte(f.Source), 0600); err != nil {
				t.Fatal(err)
			}
			var first, firstBackup string
			for i, p := range f.Phases {
				if p.Phase != []string{"migrate", "restart"}[i] {
					t.Fatal("wrong phase")
				}
				if errs := MigrateFlatSecrets([]UserDirectories{{"root": root, "backups": backups}}); len(errs) != 0 {
					t.Fatal(errs)
				}
				data, err := os.ReadFile(target)
				if err != nil {
					t.Fatal(err)
				}
				var store struct {
					Generic []struct{ ID string } `json:"api_key_generic"`
				}
				if json.Unmarshal(data, &store) != nil || len(store.Generic) != 1 || !flatSecretUUIDPattern.MatchString(store.Generic[0].ID) {
					t.Fatal("generated record identity is invalid")
				}
				if strings.Replace(string(data), store.Generic[0].ID, "$ID", 1) != p.NormalizedBytes {
					t.Fatal("migrated file differs from stock")
				}
				entries, err := os.ReadDir(backups)
				if err != nil || len(entries) != p.BackupCount || len(entries) != 1 || !regexp.MustCompile(`^secrets_migration_[0-9]+\.json$`).MatchString(entries[0].Name()) {
					t.Fatal("unexpected backup inventory")
				}
				backup, err := os.ReadFile(filepath.Join(backups, entries[0].Name()))
				if err != nil || !p.BackupMatchesOriginal || string(backup) != f.Source {
					t.Fatal("backup bytes changed")
				}
				if i == 0 {
					first, firstBackup = string(data), entries[0].Name()
				} else if string(data) != first || entries[0].Name() != firstBackup {
					t.Fatal("second startup touched persisted identity or backup")
				}
			}
		})
	}
}
