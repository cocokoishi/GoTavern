package e2e

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

type saveRewriteKind struct {
	folder, endpoint string
	group            bool
}

var saveRewriteKinds = []saveRewriteKind{
	{"chats", "/api/chats/save", false},
	{"groupChats", "/api/chats/group/save", true},
}

func (k saveRewriteKind) body(name, slug string) (request, file string) {
	header := fmt.Sprintf(`{"chat_metadata":{"integrity":%q}}`, slug)
	msg := fmt.Sprintf(`{"mes":%q}`, "replacement-"+slug)
	if k.group {
		return fmt.Sprintf(`{"id":%q,"chat":[%s,%s]}`, name, header, msg), header + "\n" + msg
	}
	return fmt.Sprintf(`{"avatar_url":%q,"file_name":%q,"chat":[%s,%s]}`, crashAvatar+".png", name, header, msg), header + "\n" + msg
}

func (k saveRewriteKind) dir(t *testing.T, dataRoot string) string {
	t.Helper()
	dirs, err := startup.DirectoriesForUser(dataRoot, "default-user")
	if err != nil {
		t.Fatal(err)
	}
	dir := dirs[k.folder]
	if !k.group {
		dir = filepath.Join(dir, crashAvatar)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	return dir
}

// Linux rchar counts bytes returned by read syscalls, even with a warm
// page cache. A full reread of this synthetic history can't hide behind
// OS caching, disk speed, or noisy wall-clock timings.
func TestChatReplacementDoesNotRereadOldHistory(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("requires Linux process I/O counters")
	}
	tree := newSharedRootTree(t)
	install := t.TempDir()
	server := bootServerIn(t, install, install, tree.dataRoot, nil)
	defer server.stop()
	client := &crashClient{server: server, sess: openSession(t, server.origin)}
	stat := fmt.Sprintf("/proc/%d/io", server.command.Process.Pid)
	read := func(t *testing.T) uint64 {
		t.Helper()
		raw, err := os.ReadFile(stat)
		if err != nil {
			if os.IsPermission(err) || os.IsNotExist(err) {
				t.Skipf("process I/O counters unavailable: %v", err)
			}
			t.Fatal(err)
		}
		for _, line := range strings.Split(string(raw), "\n") {
			if count, ok := strings.CutPrefix(line, "rchar: "); ok {
				value, err := strconv.ParseUint(count, 10, 64)
				if err != nil {
					t.Fatal(err)
				}
				return value
			}
		}
		t.Fatal("missing rchar counter")
		return 0
	}
	for _, k := range saveRewriteKinds {
		t.Run(k.folder, func(t *testing.T) {
			const name, slug = "large-replacement", "same-slug"
			target := filepath.Join(k.dir(t, tree.dataRoot), name+".jsonl")
			old := append([]byte(fmt.Sprintf("{\"chat_metadata\":{\"integrity\":%q}}\n", slug)),
				bytes.Repeat([]byte(`{"mes":"`+strings.Repeat("x", 1024)+`"}`+"\n"), 12*1024)...)
			if err := os.WriteFile(target, old, 0o600); err != nil {
				t.Fatal(err)
			}
			request, want := k.body(name, slug)
			before := read(t)
			status, body, err := client.post(k.endpoint, request)
			reads := read(t) - before
			if err != nil || status != http.StatusOK || body != `{"ok":true}` {
				t.Fatalf("replacement: %d %q %v", status, body, err)
			}
			if got, err := os.ReadFile(target); err != nil || string(got) != want {
				t.Fatalf("replacement on disk: got %d bytes (%v), want %q", len(got), err, want)
			}
			t.Logf("%d-byte old history, replacement read %d process bytes", len(old), reads)
			if reads > 1024*1024 {
				t.Fatalf("save read %d bytes for a %d-byte old file; only the header should be needed", reads, len(old))
			}
		})
	}
}

// From a legacy header with no slug, exactly one independent writer may
// establish a new slug. The second must check that new header under the lock.
func TestTwoProcessesChatReplacementChecksCurrentIntegrity(t *testing.T) {
	tree := newSharedRootTree(t)
	a, b := tree.twoClients(t)
	defer a.server.stop()
	defer b.server.stop()
	for _, k := range saveRewriteKinds {
		t.Run(k.folder, func(t *testing.T) {
			dir := k.dir(t, tree.dataRoot)
			for wave := 0; wave < 8; wave++ {
				name := fmt.Sprintf("integrity-%d", wave)
				target := filepath.Join(dir, name+".jsonl")
				if err := os.WriteFile(target, []byte("{\"chat_metadata\":{}}\n{\"mes\":\"old\"}"), 0o600); err != nil {
					t.Fatal(err)
				}
				type result struct {
					status      int
					reply, want string
					err         error
				}
				done, ready := make(chan result, 2), make(chan struct{})
				for i, c := range []*crashClient{a, b} {
					req, want := k.body(name, fmt.Sprintf("writer-%d", i))
					go func(c *crashClient, req, want string) {
						<-ready
						status, reply, err := c.post(k.endpoint, req)
						done <- result{status, reply, want, err}
					}(c, req, want)
				}
				close(ready)
				x, y := <-done, <-done
				if x.status == http.StatusBadRequest {
					x, y = y, x
				}
				if x.err != nil || x.status != http.StatusOK || x.reply != `{"ok":true}` ||
					y.err != nil || y.status != http.StatusBadRequest || y.reply != `{"error":"integrity"}` {
					t.Fatalf("wave %d: expected one success and one integrity rejection: %+v %+v", wave, x, y)
				}
				if got, err := os.ReadFile(target); err != nil || string(got) != x.want {
					t.Fatalf("wave %d stored %q, want winning bytes %q (%v)", wave, got, x.want, err)
				}
			}
		})
	}
}
