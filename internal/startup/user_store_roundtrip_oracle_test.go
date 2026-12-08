package startup

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// Carry each recorded stock profile and avatar across two Go startup passes.
// The recorder separately exercises the inverse direction using real node-persist.
func TestExistingStockUserAndAvatarSurviveRepeatedGoStartup(t *testing.T) {
	for _, p := range []struct{ version, commit, file string }{
		{"1.19.0", "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "sillytavern-1.19.0-user-storage-roundtrip.json"},
		{"1.19.1", "82b64a45c34facbc98ff4b9f33c067d3ccab6a17", "1.19.1/user-storage-roundtrip.json"},
	} {
		t.Run(p.version, func(t *testing.T) {
			var f struct {
				Baseline  struct{ Version, Commit string }
				Scenarios struct {
					NodeWritten struct {
						GoObservedHandles  []string
						NodeReadBackUser   json.RawMessage
						NodeReadBackAvatar string
					}
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", p.file))
			if err != nil {
				t.Fatal(err)
			}
			if json.Unmarshal(b, &f) != nil || f.Baseline.Version != p.version || f.Baseline.Commit != p.commit {
				t.Fatal("unexpected oracle identity")
			}
			recorded := f.Scenarios.NodeWritten
			if !reflect.DeepEqual(recorded.GoObservedHandles, []string{"roundtrip"}) || !json.Valid(recorded.NodeReadBackUser) || recorded.NodeReadBackAvatar == "" {
				t.Fatal("missing recorded user or avatar")
			}
			root := t.TempDir()
			store := filepath.Join(root, storageFolder)
			if err := os.MkdirAll(store, 0700); err != nil {
				t.Fatal(err)
			}
			avatar, err := json.Marshal(recorded.NodeReadBackAvatar)
			if err != nil {
				t.Fatal(err)
			}
			records := map[string][]byte{}
			for key, value := range map[string]json.RawMessage{"user:roundtrip": recorded.NodeReadBackUser, "avatar:roundtrip": avatar} {
				raw, err := json.Marshal(struct {
					Key   string          `json:"key"`
					Value json.RawMessage `json:"value"`
				}{key, value})
				if err != nil {
					t.Fatal(err)
				}
				filename := filepath.Join(store, storeFilename(key))
				if err = os.WriteFile(filename, raw, 0600); err != nil {
					t.Fatal(err)
				}
				records[filename] = raw
			}
			for i := 0; i < 2; i++ {
				handles, err := InitializeUserStorage(root)
				if err != nil || !reflect.DeepEqual(handles, recorded.GoObservedHandles) {
					t.Fatalf("startup %d: handles=%v err=%v", i+1, handles, err)
				}
				for path, want := range records {
					got, err := os.ReadFile(path)
					if err != nil || !bytes.Equal(got, want) {
						t.Fatalf("startup %d altered record %s (%v)", i+1, filepath.Base(path), err)
					}
				}
				if _, err := os.Stat(filepath.Join(store, storeFilename("user:default-user"))); !os.IsNotExist(err) {
					t.Fatalf("startup %d created an unexpected account: %v", i+1, err)
				}
			}
		})
	}
}
