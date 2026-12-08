package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestStockAuthenticatedAdminDeleteLifecycle(t *testing.T) {
	type userState struct {
		Account, Directory bool
		Sentinel           *string
	}
	// 1.19.0 records ordinary retries as success; this candidate targets 1.19.1.
	const version = "1.19.1"
	const pin = "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"
	var f struct {
		Baseline struct{ Version, Commit string }
		Before   map[string]userState
		Steps    []struct {
			Body   map[string]any
			Status int
			Reply  any
			State  map[string]userState
		}
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "admin-delete-lifecycle.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Steps) != 4 {
		t.Fatal("unexpected inventory")
	}
	root := t.TempDir()
	h, cookie, csrf := a19PinAuthenticatedHandler(t, root)
	handles := []string{"retain-user", "purge-user", "sibling-user"}
	for _, name := range handles {
		b, err := json.Marshal(map[string]any{"handle": name, "name": name, "created": 1700000000000, "password": "", "admin": false, "enabled": true, "salt": ""})
		if err != nil {
			t.Fatal(err)
		}
		if err = startup.SetNodePersistRecord(root, "user:"+name, b); err != nil {
			t.Fatal(err)
		}
		dir := filepath.Join(root, name, "notes")
		if err = os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, "sentinel.txt"), []byte("Synthetic retained bytes: "+name+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	exists := func(path string) bool {
		t.Helper()
		_, err := os.Stat(path)
		if errors.Is(err, os.ErrNotExist) {
			return false
		}
		if err != nil {
			t.Fatal(err)
		}
		return true
	}
	digest := func(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }
	check := func(want map[string]userState) {
		t.Helper()
		got := map[string]userState{}
		for _, name := range handles {
			u := userState{Account: exists(filepath.Join(root, "_storage", digest([]byte("user:"+name)))), Directory: exists(filepath.Join(root, name))}
			file := filepath.Join(root, name, "notes", "sentinel.txt")
			if exists(file) {
				b, err := os.ReadFile(file)
				if err != nil {
					t.Fatal(err)
				}
				v := digest(b)
				u.Sentinel = &v
			}
			got[name] = u
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("account/data snapshots differ: got %+v want %+v", got, want)
		}
	}
	check(f.Before)
	inputs := []map[string]any{{"handle": "retain-user"}, {"handle": "retain-user", "purge": false}, {"handle": "purge-user", "purge": true}, {"handle": "purge-user", "purge": false}}
	for i, step := range f.Steps {
		if !reflect.DeepEqual(step.Body, inputs[i]) || step.Status != []int{204, 404, 204, 404}[i] {
			t.Fatal("unexpected scenario")
		}
		if i == 1 || i == 3 {
			h, cookie, csrf = a19PinAuthenticatedHandler(t, root)
			check(f.Steps[i-1].State)
		}
		b, err := json.Marshal(step.Body)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("POST", "/api/users/delete", bytes.NewReader(b))
		req.Header.Set("Cookie", cookie)
		req.Header.Set("X-CSRF-Token", csrf)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != step.Status {
			t.Fatalf("step %d: got %d want %d", i, w.Code, step.Status)
		}
		var reply any
		if w.Body.Len() > 0 {
			if err = json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
				t.Fatal(err)
			}
		}
		if !reflect.DeepEqual(reply, step.Reply) {
			t.Fatalf("step %d: got %v want %v", i, reply, step.Reply)
		}
		check(step.State)
	}
}
