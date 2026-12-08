package startup

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestAccessLogNormalStockRestart(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "access-log-normal.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline struct{ Version, Commit string }
				Cases    []struct {
					Name            string
					Legacy, Current *string
					Runs            []struct {
						Moved           bool
						Legacy, Current *string
					}
				}
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Cases) != 5 {
				t.Fatal("wrong baseline/case count")
			}
			for _, c := range f.Cases {
				t.Run(c.Name, func(t *testing.T) {
					install := t.TempDir()
					data := filepath.Join(install, "data")
					if err := os.Mkdir(data, 0700); err != nil {
						t.Fatal(err)
					}
					legacy := filepath.Join(install, "access.log")
					current := filepath.Join(data, "access.log")
					for name, contents := range map[string]*string{legacy: c.Legacy, current: c.Current} {
						if contents != nil {
							if err := os.WriteFile(name, []byte(*contents), 0600); err != nil {
								t.Fatal(err)
							}
						}
					}
					if len(c.Runs) != 2 {
						t.Fatal("expected two startup attempts")
					}
					for i, r := range c.Runs {
						result := MigrateAccessLog(install, data)
						if len(result.Errors) != 0 || result.Migrated != r.Moved {
							t.Fatalf("startup %d: result %+v; stock moved %t", i, result, r.Moved)
						}
						for name, want := range map[string]*string{legacy: r.Legacy, current: r.Current} {
							got, err := os.ReadFile(name)
							if want == nil {
								if !errors.Is(err, os.ErrNotExist) {
									t.Fatalf("startup %d expected no %s, got %q (%v)", i, name, got, err)
								}
							} else if err != nil || string(got) != *want {
								t.Fatalf("startup %d %s got %q (%v) want %q", i, name, got, err, *want)
							}
						}
					}
				})
			}
		})
	}
}
