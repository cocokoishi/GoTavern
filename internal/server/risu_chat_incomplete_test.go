package server

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// Observed on SillyTavern 1.19.1 (82b64a45), POST /api/chats/import.
func TestRisuIncompleteExportMatchesStock(t *testing.T) {
	h := newDataSafetyHarness(t)
	if err := os.MkdirAll(filepath.Join(h.dataRoot, "_uploads"), 0700); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h.handler)
	defer srv.Close()
	for _, tc := range []struct {
		name, data string
		ok         bool
	}{{"Missing", "{}", false}, {"Null", `{"message":null}`, false}, {"Empty", `{"message":[]}`, true}} {
		t.Run(tc.name, func(t *testing.T) {
			dir := filepath.Join(h.directories["chats"], tc.name)
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			var buf bytes.Buffer
			w := multipart.NewWriter(&buf)
			for k, v := range map[string]string{"avatar_url": tc.name + ".png", "character_name": tc.name, "user_name": "Alice", "file_type": "json"} {
				if err := w.WriteField(k, v); err != nil {
					t.Fatal(err)
				}
			}
			f, err := w.CreateFormFile("avatar", "chat.json")
			if err != nil {
				t.Fatal(err)
			}
			if _, err = io.WriteString(f, `{"type":"risuChat","data":`+tc.data+"}"); err != nil {
				t.Fatal(err)
			}
			if err = w.Close(); err != nil {
				t.Fatal(err)
			}
			req, err := http.NewRequest("POST", srv.URL+"/api/chats/import", &buf)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Cookie", h.cookie)
			req.Header.Set("X-CSRF-Token", h.csrf)
			req.Header.Set("Content-Type", w.FormDataContentType())
			res, err := srv.Client().Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			body, err := io.ReadAll(res.Body)
			if err != nil {
				t.Fatal(err)
			}
			files, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			if res.StatusCode != 200 {
				t.Fatalf("HTTP %d: %s", res.StatusCode, body)
			}
			if !tc.ok {
				if string(body) != `{"error":true}` || len(files) != 0 {
					t.Errorf("expected {error:true} and no files; got %s and %d files", body, len(files))
				}
				return
			}
			var reply struct {
				Res       bool
				FileNames []string
			}
			if err = json.Unmarshal(body, &reply); err != nil || !reply.Res || len(files) != 1 || len(reply.FileNames) != 1 || files[0].Name() != reply.FileNames[0] {
				t.Fatalf("empty array response %s, files %v", body, files)
			}
			got, err := os.ReadFile(filepath.Join(dir, files[0].Name()))
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != `{"chat_metadata":{},"user_name":"unused","character_name":"unused"}` {
				t.Errorf("stock header differs: %q", got)
			}
		})
	}
}
