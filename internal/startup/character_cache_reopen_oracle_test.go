package startup

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Verify startup preserves a normal stock node-persist record. This does not
// claim that the Go character reader itself writes or consumes the disk cache.
func TestCharacterCacheVerifyPreservesOrdinaryStockRecord(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "character-cache-reopen.json"))
			if err != nil {
				t.Fatal(err)
			}
			type record struct {
				Key   string `json:"key"`
				Value string `json:"value"`
			}
			var f struct {
				Baseline struct{ Version, Commit string }
				Marker   string
				Phases   []struct {
					Phase         string
					Directory     bool
					Before, After *string
					Record        *record
				}
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Phases) != 3 || f.Marker == "" {
				t.Fatal("wrong baseline or phases")
			}
			root := t.TempDir()
			chars := filepath.Join(root, "default-user", "characters")
			if err := os.MkdirAll(chars, 0700); err != nil {
				t.Fatal(err)
			}
			card := filepath.Join(chars, "Reader.png")
			if err := os.WriteFile(card, []byte("synthetic file"), 0600); err != nil {
				t.Fatal(err)
			}
			when := time.UnixMilli(1700000000000)
			if err := os.Chtimes(card, when, when); err != nil {
				t.Fatal(err)
			}
			dir := filepath.Join(root, "_cache", "characters")
			key := card + "-1700000000000"
			file := filepath.Join(dir, storeFilename(key))
			for i, phase := range f.Phases {
				if phase.Phase != []string{"disabled", "populate", "reopen"}[i] {
					t.Fatal("unexpected phase sequence")
				}
				if errs := VerifyCharacterDiskCache(root, []UserDirectories{{"characters": chars}}, i != 0); len(errs) != 0 {
					t.Fatal(errs)
				}
				_, err := os.Stat(dir)
				if (err == nil) != phase.Directory || (err != nil && !errors.Is(err, os.ErrNotExist)) {
					t.Fatalf("%s directory: %v", phase.Phase, err)
				}
				observed, err := os.ReadFile(file)
				if phase.Before == nil {
					if !errors.Is(err, os.ErrNotExist) {
						t.Fatal("unexpected pre-existing record", err)
					}
				} else {
					var rec record
					if err != nil || json.Unmarshal(observed, &rec) != nil || rec.Key != key || rec.Value != *phase.Before {
						t.Fatalf("reopened record = %s (%v)", observed, err)
					}
				}
				if i == 0 {
					continue
				}
				if phase.Record == nil || phase.Record.Key != "$CARD-MTIME" || phase.Record.Value != f.Marker || phase.After == nil || *phase.After != phase.Record.Value {
					t.Fatal("inconsistent upstream record")
				}
				canonical, err := json.Marshal(record{key, phase.Record.Value})
				if err != nil {
					t.Fatal(err)
				}
				if i == 1 {
					if err := os.WriteFile(file, canonical, 0600); err != nil {
						t.Fatal(err)
					}
				} else if string(observed) != string(canonical) {
					t.Fatal("verify changed the stock record bytes")
				}
			}
		})
	}
}
