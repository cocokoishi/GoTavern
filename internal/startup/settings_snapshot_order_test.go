package startup

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// All timestamps and settings documents here are ordinary restored backups.
func TestRestoredSettingsSnapshotListOrder(t *testing.T) {
	data := t.TempDir()
	const handle = "default-user"
	dir := filepath.Join(data, handle, "backups")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	name := func(day int) string { return fmt.Sprintf("settings_default-user_202501%02d-120001.json", day) }
	body := func(day int) string { return fmt.Sprintf("{\"userName\":\"User %d\"}", day) }
	for _, day := range []int{6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5} {
		if err := os.WriteFile(filepath.Join(dir, name(day)), []byte(body(day)), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("restore notes"), 0644); err != nil {
		t.Fatal(err)
	}
	for n := 0; n < 2; n++ {
		got, err := ListSettingsSnapshots(data, handle)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != 12 {
			t.Fatalf("got %d snapshots, want 12", len(got))
		}
		for i, item := range got {
			if item.Name != name(i+1) || item.Size != int64(len(body(i+1))) || item.Date <= 0 {
				t.Fatalf("listing %d index %d: got %+v, want %s with its file metadata", n, i, item, name(i+1))
			}
		}
	}
}
