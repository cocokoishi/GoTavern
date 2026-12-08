package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

// Drive the authenticated handlers: never plant a backup file on disk.
func TestChatBackupRetrievalFromSavedChat(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "chat-backup-retrieval.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline                           struct{ Version, Commit string }
				Chat                               json.RawMessage
				Entry                              map[string]any
				ContentType, Disposition, Download string
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || f.Download == "" {
				t.Fatal("wrong stock baseline/download")
			}
			const user = "default-user"
			h := newChatBackupTestHarness(t, "", "")
			list := func() []map[string]any {
				r := h.serve("POST", "/api/backups/chat/get", h.cookies[user], h.tokens[user], []byte("{}"))
				var v []map[string]any
				if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &v) != nil || v == nil {
					t.Fatalf("list %d: %s", r.Code, r.Body)
				}
				return v
			}
			if len(list()) != 0 {
				t.Fatal("expected fresh backup directory")
			}
			if err := os.MkdirAll(filepath.Dir(h.chatFilePath(user, "Alice", "Afternoon")), 0700); err != nil {
				t.Fatal(err)
			}
			saved := h.save(user, "Alice", "Afternoon", string(f.Chat))
			if saved.Code != 200 {
				t.Fatalf("save %d %s", saved.Code, saved.Body)
			}
			entries := list()
			if len(entries) != 1 {
				t.Fatalf("entries: %#v", entries)
			}
			name, _ := entries[0]["file_name"].(string)
			if !regexp.MustCompile(`^chat_alice_[0-9]{8}-[0-9]{6}\.jsonl$`).MatchString(name) || entries[0]["file_id"] != strings.TrimSuffix(name, ".jsonl") {
				t.Fatalf("unexpected ID/name: %#v", entries)
			}
			body, _ := json.Marshal(map[string]string{"name": name})
			r := h.serve("POST", "/api/backups/chat/download", h.cookies[user], h.tokens[user], body)
			if r.Code != 200 || r.Body.String() != f.Download || r.Header().Get("Content-Type") != f.ContentType || r.Header().Get("Content-Disposition") != strings.ReplaceAll(f.Disposition, "$BACKUP", name) {
				t.Fatalf("download %d %v %s", r.Code, r.Header(), r.Body)
			}
			if !reflect.DeepEqual(entries, list()) {
				t.Fatal("download mutated listing")
			}
			entries[0]["file_id"] = "$ID"
			entries[0]["file_name"] = "$BACKUP"
			if !reflect.DeepEqual(entries[0], f.Entry) {
				t.Fatalf("listing got %#v; want %#v", entries[0], f.Entry)
			}
		})
	}
}
