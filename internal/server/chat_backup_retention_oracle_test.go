package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestStockChatBackupRetentionAcrossReopens(t *testing.T) {
	for v, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Seeds    map[string]struct {
					Body  string
					Mtime int64
				}
				Before map[string]string
				Steps  []struct {
					Card, Message, Saved string
					Backups              map[string]string
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "chat-backup-retention.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != v || f.Baseline.Commit != pin || len(f.Seeds) != 5 || len(f.Steps) != 2 {
				t.Fatal("unexpected evidence inventory")
			}
			t.Setenv("SILLYTAVERN_BACKUPS_COMMON_NUMBEROFBACKUPS", "2")
			t.Setenv("SILLYTAVERN_BACKUPS_CHAT_MAXTOTALBACKUPS", "3")
			t.Setenv("SILLYTAVERN_BACKUPS_CHAT_THROTTLEINTERVAL", "0")
			t.Setenv("SILLYTAVERN_BACKUPS_CHAT_ENABLED", "true")
			root, install := t.TempDir(), t.TempDir()
			h := newChatBackupTestHarness(t, root, install)
			dir := h.directories["default-user"]["backups"]
			for name, s := range f.Seeds {
				if name != filepath.Base(name) {
					t.Fatal("unexpected seed")
				}
				writeChatBackupTestFile(t, filepath.Join(dir, name), s.Body, time.Unix(s.Mtime, 0))
			}
			digest := func(p string) string {
				t.Helper()
				b, err := os.ReadFile(p)
				if err != nil {
					t.Fatal(err)
				}
				s := sha256.Sum256(b)
				return hex.EncodeToString(s[:])
			}
			pattern := regexp.MustCompile(`^chat_(alice|birch)_[0-9]{8}-[0-9]{6}\.jsonl$`)
			check := func(want map[string]string) {
				t.Helper()
				got := map[string]string{}
				entries, err := os.ReadDir(dir)
				if err != nil {
					t.Fatal(err)
				}
				for _, e := range entries {
					name := e.Name()
					key := name
					if _, ok := f.Seeds[name]; !ok {
						parts := pattern.FindStringSubmatch(name)
						if parts == nil {
							t.Fatalf("unexpected backup name %s", name)
						}
						key = "chat_" + parts[1] + "_NEW.jsonl"
					}
					if _, dup := got[key]; dup {
						t.Fatalf("duplicate generated backup for %s", key)
					}
					got[key] = digest(filepath.Join(dir, name))
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("inventory: got %v want %v", got, want)
				}
			}
			check(f.Before)
			for i, s := range f.Steps {
				if s.Card != []string{"Alice", "Birch"}[i] || s.Message != "Hello from "+s.Card {
					t.Fatal("unexpected save")
				}
				if i > 0 {
					h = newChatBackupTestHarness(t, root, install)
					check(f.Steps[i-1].Backups)
				}
				if err := os.MkdirAll(filepath.Dir(h.chatFilePath("default-user", s.Card, "chat")), 0700); err != nil {
					t.Fatal(err)
				}
				chat := strings.ReplaceAll(chatBackupTestChatRequest(s.Message), `"Alice"`, `"`+s.Card+`"`)
				r := h.save("default-user", s.Card, "chat", chat)
				if r.Code != 200 {
					t.Fatalf("save: %d %s", r.Code, r.Body.String())
				}
				if digest(h.chatFilePath("default-user", s.Card, "chat")) != s.Saved {
					t.Fatal("saved chat content mismatch")
				}
				check(s.Backups)
			}
		})
	}
}
