package server

import (
	"bytes"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestOrdinaryOwnedAttachmentExistenceMatchesStock(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				URLs     []string
				Content  string
				Results  []map[string]bool
			}
			data, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "owned-attachments.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(data, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != commit || !reflect.DeepEqual(f.URLs, []string{"user/files/notes.txt", "user/files/tomorrow.txt"}) || f.Content == "" || len(f.Results) != 2 {
				t.Fatal("unexpected evidence inventory")
			}
			root := t.TempDir()
			handler, cookie, token := a19PinAuthenticatedHandler(t, root)
			dirs, err := startup.DirectoriesForUser(root, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			files := dirs["files"]
			if err = os.MkdirAll(files, 0700); err != nil {
				t.Fatal(err)
			}
			existing := filepath.Join(files, "notes.txt")
			if err = os.WriteFile(existing, []byte(f.Content), 0600); err != nil {
				t.Fatal(err)
			}
			body, _ := json.Marshal(map[string][]string{"urls": f.URLs})
			for i, want := range f.Results {
				request := httptest.NewRequest("POST", "/api/files/verify", bytes.NewReader(body))
				request.Header.Set("Content-Type", "application/json")
				request.Header.Set("Cookie", cookie)
				request.Header.Set("X-CSRF-Token", token)
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, request)
				var got map[string]bool
				if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, want) {
					t.Fatalf("read %d: status %d, body %s, expected %v", i+1, w.Code, w.Body.Bytes(), want)
				}
				names, err := os.ReadDir(files)
				if err != nil || len(names) != 1 || names[0].Name() != "notes.txt" {
					t.Fatalf("read %d changed file list: %v %v", i+1, names, err)
				}
				b, err := os.ReadFile(existing)
				if err != nil || string(b) != f.Content {
					t.Fatalf("read %d changed file contents", i+1)
				}
			}
		})
	}
}
