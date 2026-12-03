package e2e

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// A successful import creates a new chat, not an update to the one another
// request just created. Drive both HTTP listeners against one shared data root
// and check every returned name still owns exactly its submitted bytes.
func TestTwoProcessesOneDataRootChatImportsKeepEveryFile(t *testing.T) {
	tree := newSharedRootTree(t)
	a, b := tree.twoClients(t)
	defer a.server.stop()
	defer b.server.stop()
	clients := [2]*crashClient{a, b}
	dirs, err := startup.DirectoriesForUser(tree.dataRoot, "default-user")
	if err != nil {
		t.Fatal(err)
	}
	characterDir := filepath.Join(dirs["chats"], crashAvatar)
	if err := os.MkdirAll(characterDir, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, endpoint, directory string
		group                     bool
	}{
		{"solo", "/api/chats/import", characterDir, false},
		{"group", "/api/chats/group/import", dirs["groupChats"], true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const count = 48
			type result struct {
				id   int
				name string
			}
			ready := make(chan struct{})
			completed := make(chan result, count)
			want := make([][]byte, count)
			for i := range count {
				want[i] = []byte(fmt.Sprintf("{\"user_name\":\"Tester\"}\n{\"name\":\"Tester\",\"mes\":\"%s-import-%02d\"}", tc.name, i))
				body, contentType := importBody(t, want[i])
				go func() {
					<-ready
					status, raw, err := clients[i%len(clients)].postMultipart(tc.endpoint, contentType, body)
					var reply struct {
						Res       json.RawMessage `json:"res"`
						FileNames []string        `json:"fileNames"`
					}
					name := ""
					if err != nil || status != http.StatusOK || json.Unmarshal([]byte(raw), &reply) != nil {
						t.Errorf("import %d: HTTP %d %s (%v)", i, status, raw, err)
					} else if tc.group {
						var id string
						if json.Unmarshal(reply.Res, &id) != nil || id == "" {
							t.Errorf("group import %d did not return an ID: %s", i, raw)
						} else {
							name = id + ".jsonl"
						}
					} else if len(reply.FileNames) == 1 && string(reply.Res) == "true" {
						name = reply.FileNames[0]
					} else {
						t.Errorf("solo import %d did not return exactly one file: %s", i, raw)
					}
					completed <- result{i, name}
				}()
			}
			close(ready)
			seen := make(map[string]int, count)
			for range count {
				got := <-completed
				if got.name == "" {
					continue
				}
				if prev, duplicate := seen[got.name]; duplicate {
					t.Errorf("imports %d and %d both returned %q", prev, got.id, got.name)
				}
				if got.name != filepath.Base(got.name) || !strings.HasSuffix(got.name, ".jsonl") {
					t.Errorf("import %d returned an invalid filename %q", got.id, got.name)
					continue
				}
				seen[got.name] = got.id
				disk, err := os.ReadFile(filepath.Join(tc.directory, got.name))
				if err != nil || !bytes.Equal(disk, want[got.id]) {
					t.Errorf("import %d at %q did not preserve its own payload: %q (%v)", got.id, got.name, disk, err)
				}
			}
			if len(seen) != count {
				t.Errorf("got %d distinct names for %d simultaneous imports", len(seen), count)
			}
		})
	}
}
