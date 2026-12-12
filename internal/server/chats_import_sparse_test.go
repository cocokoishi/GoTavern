package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

// Stock 1.19.1 chats.js:279-300, 844-865: flattenSwipe reads swipe.message.
// A null slot throws, cancelling conversion for the WHOLE upload, even rows
// already processed. Compare files, not just parsed responses: when falling
// back the server copies the original bytes, not a UTF-8 reconstruction.
func TestChatImportSparseSwipesPreserveTheOriginalUpload(t *testing.T) {
	root := t.TempDir()
	if _, err := startup.EnsureDirectories(t.TempDir(), root, []string{"default-user"}); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "default-user", "chats", "Seraphina")
	for _, p := range []string{dir, filepath.Join(root, "_uploads")} {
		if err := os.MkdirAll(p, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	handler, cookie, token := a19PinAuthenticatedHandler(t, root)
	fields := map[string]string{"avatar_url": "Seraphina.png", "character_name": "Seraphina", "user_name": "Reader", "file_type": "jsonl"}
	const header = `{"user_name":"Reader","chat_metadata":{"origin":"legacy"}}`
	const nested = `{"name":"Seraphina","mes":{"message":"嵌套"},"swipes":[{"message":"一"},"二"]}`
	const flat = `{"name":"Seraphina","mes":"嵌套","swipes":["一","二"]}`
	const sparse = `{"name":"Seraphina","mes":"原文","swipes":["A",null,"B"]}`
	const ordinary = `{"name":"Seraphina","mes":"Tea","swipes":["A","B"]}`
	const partial = `{"name":"Seraphina","swipes":[{},{"message":""},false,7,{"message":"C"}]}`
	const partialFlat = `{"name":"Seraphina","swipes":[{},{"message":""},false,7,"C"]}`
	const missing = `{"name":"Seraphina","swipes":null}`
	const truncated = `{"swipes":[nu`
	const legacy = "{\"name\":\"Reader\",\"mes\":\"old\xe2\x82\"}"
	held := map[string]string{}
	for _, tc := range []struct {
		name, row, normalized string
		fallback              bool
	}{
		{"first null", `{"swipes":[null,"B"]}`, "", true},
		{"middle null", sparse, "", true},
		{"last null", `{"swipes":[{"message":"A"},null]}`, "", true},
		{"invalid UTF-8 after null", sparse + "\r\n" + legacy, "", true},
		{"ordinary", ordinary, ordinary, false},
		{"partial swipes", partial, partialFlat, false},
		{"null list is not a null slot", missing, missing, false},
		{"partial JSON line is kept", truncated, truncated + "\r", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := header + "\r\n" + nested + "\r\n" + tc.row + "\r\n"
			want := raw
			if !tc.fallback {
				want = header + "\n" + flat + "\n" + tc.normalized + "\n"
			}
			ct, body := a20MultipartRequest(t, fields, "avatar", "archive.jsonl", []byte(raw))
			req := httptest.NewRequest(http.MethodPost, "/api/chats/import", strings.NewReader(body))
			req.Header.Set("Content-Type", ct)
			req.Header.Set("Cookie", cookie)
			req.Header.Set("X-CSRF-Token", token)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			var result struct {
				Res       bool
				FileNames []string
			}
			if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil || !result.Res || len(result.FileNames) != 1 {
				t.Fatalf("import: %d %s", rec.Code, rec.Body.String())
			}
			name := result.FileNames[0]
			if _, exists := held[name]; exists || filepath.Base(name) != name {
				t.Fatalf("bad or repeated import name: %q", name)
			}
			held[name] = want
			got, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil || string(got) != want {
				t.Errorf("archive %q: got %q (%v), want %q", name, got, err, want)
			}
			for folder, count := range map[string]int{dir: len(held), filepath.Join(root, "_uploads"): 0} {
				entries, err := os.ReadDir(folder)
				if err != nil || len(entries) != count {
					t.Fatalf("unexpected files in %s: %v (%v)", folder, entries, err)
				}
			}
		})
	}
	for name, want := range held {
		if got, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(got) != want {
			t.Errorf("archive %q did not retain its original result (%v)", name, err)
		}
	}
}
