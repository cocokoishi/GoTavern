package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

// The staged oracle records ordinary anonymous navigation, a real login and
// reuse of the server-issued cookie. It is not a replacement for the broader
// historical account-session corpus. Build identity is tested against the
// actively advertised fixture, not silently ignored while the repin is staged.
func TestOrdinaryAccountSessionMatchesNode191(t *testing.T) {
	type step struct {
		Status                        int
		ContentType, Location, SHA256 string
		Cookies, Bytes, TokenBytes    int
		JSON                          any
	}
	var fixture struct {
		SchemaVersion int
		Baseline      struct{ Version, Commit string }
		Steps         map[string]step
	}
	root := filepath.Join("..", "..", "tests", "oracle")
	load := func(file string, dst any) {
		t.Helper()
		b, e := os.ReadFile(filepath.Join(root, file))
		if e != nil {
			t.Fatal(e)
		}
		if e = json.Unmarshal(b, dst); e != nil {
			t.Fatal(e)
		}
	}
	load(filepath.Join("1.19.1", "account-session-ordinary.json"), &fixture)
	if fixture.SchemaVersion != 1 || fixture.Baseline.Version != "1.19.1" || fixture.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" {
		t.Fatal("wrong staged account oracle identity")
	}
	var stagedFresh struct {
		Baseline struct{ Version, Commit string }
		HTTP     struct{ Responses map[string]struct{ Body any } }
	}
	load(filepath.Join("1.19.1", "fresh-start.json"), &stagedFresh)
	if stagedFresh.Baseline != fixture.Baseline || !reflect.DeepEqual(stagedFresh.HTTP.Responses["/version"].Body, fixture.Steps["signedInVersion"].JSON) {
		t.Fatal("fresh and signed-in 1.19.1 Node identity differ")
	}
	data := t.TempDir()
	store := filepath.Join(data, userStorageFolder)
	if err := os.MkdirAll(store, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(store, nodeStoreFilename("user:default-user")), []byte(`{"key":"user:default-user","value":{"handle":"default-user","name":"User","created":1700000000000,"password":"","admin":true,"enabled":true,"salt":""}}`), 0600); err != nil {
		t.Fatal(err)
	}
	h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{DataRoot: data, AccountsEnabled: true, CookieSecret: "synthetic-account-session-191"})
	jar := map[string]*http.Cookie{}
	var token string
	cases := []struct{ name, method, path, body string }{
		{"anonymousRoot", "GET", "/", ""}, {"anonymousVersion", "GET", "/version", ""}, {"loginPage", "GET", "/login?noauto=1", ""},
		{"csrf", "GET", "/csrf-token", ""}, {"userList", "POST", "/api/users/list", "{}"}, {"login", "POST", "/api/users/login", `{"handle":"default-user"}`},
		{"signedInVersion", "GET", "/version", ""}, {"ping", "POST", "/api/ping", ""},
	}
	if len(fixture.Steps) != len(cases) {
		t.Fatalf("unreplayed fixture step: %d != %d", len(fixture.Steps), len(cases))
	}
	for _, c := range cases {
		want, ok := fixture.Steps[c.name]
		if !ok {
			t.Fatalf("missing %s", c.name)
		}
		req := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
		req.Header.Set("Accept", "*/*")
		req.Header.Set("Accept-Encoding", "identity")
		if c.body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if c.method == "POST" {
			req.Header.Set("X-CSRF-Token", token)
		}
		for _, cookie := range jar {
			req.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		r := w.Result()
		cookies := r.Cookies()
		if w.Code != want.Status || w.Header().Get("Content-Type") != want.ContentType || w.Header().Get("Location") != want.Location || len(cookies) != want.Cookies {
			t.Fatalf("%s: status/type/location/cookies = %d %q %q %d; want %d %q %q %d", c.name, w.Code, w.Header().Get("Content-Type"), w.Header().Get("Location"), len(cookies), want.Status, want.ContentType, want.Location, want.Cookies)
		}
		for _, cookie := range cookies {
			jar[cookie.Name] = cookie
		}
		switch c.name {
		case "csrf":
			var value struct{ Token string }
			if e := json.Unmarshal(w.Body.Bytes(), &value); e != nil {
				t.Fatal(e)
			}
			token = value.Token
			decoded, e := hex.DecodeString(token)
			if e != nil || len(decoded) != 32 || len(token) != want.TokenBytes || token != strings.ToLower(token) {
				t.Fatal("invalid server-issued token shape")
			}
		case "userList":
			var users []map[string]any
			if e := json.Unmarshal(w.Body.Bytes(), &users); e != nil {
				t.Fatal(e)
			}
			for _, u := range users {
				if _, ok := u["created"].(float64); !ok {
					t.Fatal("user creation timestamp missing")
				}
				u["created"] = "<timestamp>"
			}
			got, _ := json.Marshal(users)
			expected, _ := json.Marshal(want.JSON)
			if !bytes.Equal(got, expected) {
				t.Fatalf("user list differs: %s != %s", got, expected)
			}
		case "signedInVersion":
			identity := want.JSON
			if upstream.SillyTavernVersion != fixture.Baseline.Version {
				active := readAccountSessionFixture(t)
				if active.Baseline.Version != upstream.SillyTavernVersion || active.Baseline.Commit != upstream.SillyTavernCommit {
					t.Fatal("missing authenticated identity oracle for active pin")
				}
				identity = active.AuthenticatedVersion.Body
			}
			var got any
			if e := json.Unmarshal(w.Body.Bytes(), &got); e != nil {
				t.Fatal(e)
			}
			if !reflect.DeepEqual(got, identity) {
				t.Fatalf("authenticated active Go identity mismatch: %v != %v", got, identity)
			}
		default:
			if got := fmt.Sprintf("%x", sha256.Sum256(w.Body.Bytes())); w.Body.Len() != want.Bytes || got != want.SHA256 {
				t.Fatalf("%s body differs: bytes=%d hash=%s", c.name, w.Body.Len(), got)
			}
		}
	}
}
