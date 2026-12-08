package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// check-world-read-aliases.mjs checks this same two-book dataset on the stock router.
func TestWorldInfoReadPathsSelectSameCatalogAndBook(t *testing.T) {
	var f struct {
		Books   map[string]json.RawMessage
		Catalog json.RawMessage
	}
	fixture, err := os.ReadFile(filepath.Join("testdata", "world-read-aliases-bookset.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(fixture, &f); err != nil {
		t.Fatal(err)
	}
	install, data := t.TempDir(), t.TempDir()
	if _, err = startup.EnsureDirectories(install, data, []string{"default-user"}); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(data, "default-user", "worlds")
	for id, book := range f.Books {
		if err = os.WriteFile(filepath.Join(root, id+".json"), book, 0600); err != nil {
			t.Fatal(err)
		}
	}
	handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data, CookieSecret: "world-catalog-test-cookie", AccountsEnabled: false})
	tokenReply := httptest.NewRecorder()
	handler.ServeHTTP(tokenReply, httptest.NewRequest("GET", "/csrf-token", nil))
	var session struct{ Token string }
	if err = json.Unmarshal(tokenReply.Body.Bytes(), &session); err != nil || session.Token == "" || tokenReply.Code != 200 {
		t.Fatal("no default session", err)
	}
	for _, c := range []struct {
		route, body string
		want        json.RawMessage
	}{{"list", "{}", f.Catalog}, {"get", `{"name":"Atlas"}`, f.Books["Atlas"]}} {
		var expected bytes.Buffer
		if err = json.Compact(&expected, c.want); err != nil {
			t.Fatal(err)
		}
		for _, suffix := range []string{"", "/"} {
			route := "/api/worldinfo/" + c.route + suffix
			t.Run(route, func(t *testing.T) {
				// Both spellings retain the same ordinary CSRF requirement.
				withoutToken := httptest.NewRequest(http.MethodPost, route, bytes.NewBufferString(c.body))
				withoutToken.Header.Set("Content-Type", "application/json")
				denied := httptest.NewRecorder()
				handler.ServeHTTP(denied, withoutToken)
				if denied.Code != http.StatusForbidden {
					t.Fatalf("missing CSRF token: got %d", denied.Code)
				}
				req := httptest.NewRequest(http.MethodPost, route, bytes.NewBufferString(c.body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("X-CSRF-Token", session.Token)
				for _, cookie := range tokenReply.Result().Cookies() {
					req.AddCookie(cookie)
				}
				r := httptest.NewRecorder()
				handler.ServeHTTP(r, req)
				if r.Code != 200 || r.Header().Get("Content-Type") != "application/json; charset=utf-8" || !bytes.Equal(r.Body.Bytes(), expected.Bytes()) {
					t.Fatalf("status %d, type %q, body %.180s", r.Code, r.Header().Get("Content-Type"), r.Body.Bytes())
				}
			})
		}
	}
	for id, book := range f.Books {
		got, err := os.ReadFile(filepath.Join(root, id+".json"))
		if err != nil || !bytes.Equal(got, book) {
			t.Errorf("%s changed after reading: %v", id, err)
		}
	}
}
