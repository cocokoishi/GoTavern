package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"
)

func TestGroupMembershipEditPreservesExistingConversation(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion  int
				Baseline       struct{ Version, Commit string }
				Seed, Neighbor json.RawMessage
				Log            string
				Before         []map[string]any
				Steps          []struct {
					Request   json.RawMessage
					Response  any
					Persisted string
					Listed    []map[string]any
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "group-membership.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Steps) != 2 {
				t.Fatal("unexpected group membership fixture")
			}
			root := t.TempDir()
			u := filepath.Join(root, "default-user")
			groups := filepath.Join(u, "groups")
			chats := filepath.Join(u, "group chats")
			for _, d := range []string{groups, chats} {
				if err := os.MkdirAll(d, 0700); err != nil {
					t.Fatal(err)
				}
			}
			write := func(name string, b []byte) {
				t.Helper()
				if err := os.WriteFile(name, b, 0600); err != nil {
					t.Fatal(err)
				}
			}
			compact := func(m json.RawMessage) []byte {
				t.Helper()
				var b bytes.Buffer
				if err := json.Compact(&b, m); err != nil {
					t.Fatal(err)
				}
				return b.Bytes()
			}
			edited := filepath.Join(groups, "1001.json")
			adjacent := filepath.Join(groups, "1002.json")
			chat := filepath.Join(chats, "morning.jsonl")
			write(edited, compact(f.Seed))
			write(adjacent, compact(f.Neighbor))
			write(chat, []byte(f.Log))
			checkFile := func(p string, b []byte) {
				t.Helper()
				got, err := os.ReadFile(p)
				if err != nil || !bytes.Equal(got, b) {
					t.Fatalf("unexpected file %s: %v", filepath.Base(p), err)
				}
			}
			opts := HTTPHandlerOptions{InstallRoot: t.TempDir(), DataRoot: root, DisableCSRF: true}
			h := NewHTTPHandlerWithOptions(opts)
			list := func(want []map[string]any) {
				t.Helper()
				r := postSecretsRoute(t, h, "/api/groups/all", "{}")
				var rows []map[string]any
				if err := json.Unmarshal(r.Body.Bytes(), &rows); err != nil || r.Code != http.StatusOK {
					t.Fatalf("bad group list: %d %v", r.Code, err)
				}
				for _, row := range rows {
					for _, key := range []string{"date_added", "create_date", "date_last_chat"} {
						delete(row, key)
					}
				}
				sort.Slice(rows, func(i, j int) bool { return rows[i]["id"].(string) < rows[j]["id"].(string) })
				if !reflect.DeepEqual(rows, want) {
					t.Fatalf("groups: %+v vs stock %+v", rows, want)
				}
			}
			list(f.Before)
			for _, step := range f.Steps {
				r := postSecretsRoute(t, h, "/api/groups/edit", string(step.Request))
				var result any
				if err := json.Unmarshal(r.Body.Bytes(), &result); err != nil || r.Code != http.StatusOK || !reflect.DeepEqual(result, step.Response) {
					t.Fatalf("edit response: %d %s", r.Code, r.Body.String())
				}
				h = NewHTTPHandlerWithOptions(opts)
				list(step.Listed)
				checkFile(edited, []byte(step.Persisted))
				checkFile(adjacent, compact(f.Neighbor))
				checkFile(chat, []byte(f.Log))
			}
		})
	}
}
