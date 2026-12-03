package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
)

// Two installations choose names for groups in the same directory. Seeing
// every group through BOTH listeners distinguishes real cross-process
// coordination from a mutex that works only inside one server.
func TestTwoProcessesOneDataRootGroupCreatesKeepEveryGroup(t *testing.T) {
	tree := newSharedRootTree(t)
	a, b := tree.twoClients(t)
	defer a.server.stop()
	defer b.server.stop()
	clients := [2]*crashClient{a, b}
	type group struct {
		ID     string   `json:"id"`
		Name   string   `json:"name"`
		ChatID string   `json:"chat_id"`
		Chats  []string `json:"chats"`
	}
	const count = 24
	start := make(chan struct{})
	created := make(chan group, count)
	for i := range count {
		go func() {
			<-start
			name := fmt.Sprintf("Concurrent writers group %02d", i)
			status, body, err := clients[i%len(clients)].post("/api/groups/create", fmt.Sprintf(`{"name": %q}`, name))
			if err != nil || status != http.StatusOK {
				t.Errorf("create %s: HTTP %d %s (%v)", name, status, body, err)
				created <- group{}
				return
			}
			var got group
			if err := json.Unmarshal([]byte(body), &got); err != nil || got.Name != name || got.ID == "" ||
				got.ChatID != got.ID || len(got.Chats) != 1 || got.Chats[0] != got.ID {
				t.Errorf("create %s: invalid group/default chat %s (%v)", name, body, err)
			}
			created <- got
		}()
	}
	close(start)
	want := make(map[string]string, count)
	for range count {
		got := <-created
		if previous, exists := want[got.ID]; exists {
			t.Errorf("duplicate id %q for %q and %q", got.ID, previous, got.Name)
		}
		if got.ID != "" {
			want[got.ID] = got.Name
		}
	}
	if len(want) != count {
		t.Fatalf("received %d unique group ids, want %d", len(want), count)
	}
	for i, client := range clients {
		status, body, err := client.post("/api/groups/all", "{}")
		var listed []group
		if err != nil || status != http.StatusOK || json.Unmarshal([]byte(body), &listed) != nil {
			t.Fatalf("listener %d: unreadable group list: HTTP %d (%v) %s", i, status, err, body)
		}
		listedNames := make(map[string]string, len(listed))
		for _, item := range listed {
			listedNames[item.ID] = item.Name
		}
		for id, name := range want {
			if listedNames[id] != name {
				t.Errorf("listener %d: id %s owns %q, want %q", i, id, listedNames[id], name)
			}
		}
	}
}
