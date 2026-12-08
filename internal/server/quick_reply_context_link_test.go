package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// The saved quick reply references another set by name. Restoring that set
// must not require rewriting the owner. This tests storage/catalog data, not
// browser-side button execution.
func TestStockQuickReplyContextLinkLifecycle(t *testing.T) {
	var f struct {
		Baseline       struct{ Version, Commit string }
		Parent, Target string
		Steps          []struct {
			Action, Reply string
			Body          json.RawMessage
			Catalog       []map[string]any
			Disk          map[string]*string
		}
	}
	data, err := os.ReadFile("../../tests/oracle/1.19.1/quick-reply-context-link.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &f); err != nil || f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || f.Parent != "Travel notes" || f.Target != "Cafe choices" || len(f.Steps) != 4 {
		t.Fatal("unexpected stock capture", err)
	}
	root, install := t.TempDir(), t.TempDir()
	if _, err = startup.EnsureDirectories(install, root, []string{"default-user"}); err != nil {
		t.Fatal(err)
	}
	user := filepath.Join(root, "default-user")
	if err = os.WriteFile(filepath.Join(user, "settings.json"), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	h, cookie, token := a19PinAuthenticatedHandler(t, root)
	post := func(route string, body []byte) []byte {
		t.Helper()
		req := httptest.NewRequest("POST", route, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Cookie", cookie)
		req.Header.Set("X-CSRF-Token", token)
		r := httptest.NewRecorder()
		h.ServeHTTP(r, req)
		if r.Code != 200 {
			t.Fatalf("%s: %d", route, r.Code)
		}
		return r.Body.Bytes()
	}
	for i, s := range f.Steps {
		if s.Action != []string{"save", "save", "delete", "save"}[i] {
			t.Fatal("unexpected operation")
		}
		if got := string(post("/api/quick-replies/"+s.Action, s.Body)); got != s.Reply {
			t.Fatalf("step %d got %q want %q", i, got, s.Reply)
		}
		for j := 0; j < 2; j++ {
			if j == 1 {
				h, cookie, token = a19PinAuthenticatedHandler(t, root)
			}
			var cat struct{ QuickReplyPresets []map[string]any }
			if err = json.Unmarshal(post("/api/settings/get", []byte("{}")), &cat); err != nil {
				t.Fatal(err)
			}
			matched := []map[string]any{}
			for _, q := range cat.QuickReplyPresets {
				if q["name"] == f.Parent || q["name"] == f.Target {
					matched = append(matched, q)
				}
			}
			if !reflect.DeepEqual(matched, s.Catalog) {
				t.Fatalf("step %d reopen=%d catalog mismatch: %v want %v", i, j, matched, s.Catalog)
			}
		}
		for _, name := range []string{f.Parent, f.Target} {
			want, ok := s.Disk[name]
			if !ok {
				t.Fatal("no disk observation")
			}
			b, err := os.ReadFile(filepath.Join(user, "QuickReplies", name+".json"))
			if want == nil {
				if !os.IsNotExist(err) {
					t.Fatalf("step %d %s should be absent", i, name)
				}
			} else if err != nil || fmt.Sprintf("%x", sha256.Sum256(b)) != *want {
				t.Fatalf("step %d %s disk bytes differ: %v", i, name, err)
			}
		}
	}
}
