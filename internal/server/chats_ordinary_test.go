package server

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// These are independent stock captures, not copies of the broad historical save/get oracle.
func TestOrdinaryChatRoundTripAndJSONL(t *testing.T) {
	replayOrdinaryChatJSONL(t, "chats-ordinary.json")
}

// The parent preserves checkpoint and branch links; the snapshot preserves its own
// integrity marker and selected swipe. This does not drive the browser or follow links.
func TestOrdinaryChatBranchRecordPersistence(t *testing.T) {
	for _, scene := range []string{"branch-parent", "branch-snapshot"} {
		t.Run(scene, func(t *testing.T) { replayOrdinaryChatJSONL(t, "chat-"+scene+".json") })
	}
}

func replayOrdinaryChatJSONL(t *testing.T, fixture string) {
	t.Helper()
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, fixture))
			if err != nil {
				t.Fatal(err)
			}
			var tape struct {
				SchemaVersion int
				Baseline      struct{ Version, Commit string }
				Requests      map[string]string
				Responses     map[string]struct {
					Status            int
					ContentType, Body string
				}
				JSONL struct {
					Body, SHA256 string
					Bytes        int
				}
			}
			if err := json.Unmarshal(raw, &tape); err != nil {
				t.Fatal(err)
			}
			if tape.SchemaVersion != 1 || tape.Baseline.Version != version || tape.Baseline.Commit != commit {
				t.Fatal("wrong ordinary chat oracle identity")
			}
			data := t.TempDir()
			folder := filepath.Join(data, "default-user", "chats", "Alice")
			if err := os.MkdirAll(folder, 0700); err != nil {
				t.Fatal(err)
			}
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: t.TempDir(), DataRoot: data, CookieSecret: "ordinary-chat-session-secret", AccountsEnabled: false})
			tokenReq := httptest.NewRecorder()
			handler.ServeHTTP(tokenReq, httptest.NewRequest(http.MethodGet, "/csrf-token", nil))
			var session struct{ Token string }
			if err := json.Unmarshal(tokenReq.Body.Bytes(), &session); err != nil || tokenReq.Code != 200 || session.Token == "" {
				t.Fatalf("csrf-token: %d, %v", tokenReq.Code, err)
			}
			for _, operation := range []string{"save", "get"} {
				req := httptest.NewRequest(http.MethodPost, "/api/chats/"+operation, strings.NewReader(tape.Requests[operation]))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("X-CSRF-Token", session.Token)
				for _, c := range tokenReq.Result().Cookies() {
					req.AddCookie(c)
				}
				res := httptest.NewRecorder()
				handler.ServeHTTP(res, req)
				want := tape.Responses[operation]
				if want.Status != 200 || res.Code != want.Status || res.Header().Get("Content-Type") != want.ContentType || res.Body.String() != want.Body {
					t.Fatalf("%s: got %d %q %q; stock %+v", operation, res.Code, res.Header().Get("Content-Type"), res.Body.String(), want)
				}
			}
			saved, err := os.ReadFile(filepath.Join(folder, "afternoon.jsonl"))
			if err != nil {
				t.Fatal(err)
			}
			if string(saved) != tape.JSONL.Body || len(saved) != tape.JSONL.Bytes || fmt.Sprintf("%x", sha256.Sum256(saved)) != tape.JSONL.SHA256 {
				t.Fatalf("saved JSONL does not match %s capture: %q", version, saved)
			}
		})
	}
}
