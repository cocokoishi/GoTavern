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
	"strings"
	"testing"
	"time"
)

// Observed on SillyTavern 1.19.1 (82b64a45), POST /api/chats/import.
func TestImportIncompleteExportsMatchStock(t *testing.T) {
	h := newDataSafetyHarness(t)
	if err := os.MkdirAll(filepath.Join(h.dataRoot, "_uploads"), 0700); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h.handler)
	defer srv.Close()
	for _, tc := range []struct {
		name, data string
		ok         bool
		dates      []string
	}{
		{"Missing", "{}", false, nil},
		{"Null", `{"message":null}`, false, nil},
		{"Empty", `{"message":[]}`, true, nil},
		{"ObjectList", `{"message":{"0":{"role":"user","time":0,"data":"hello"}}}`, false, nil},
		{"InvalidISODate", `{"message":[{"role":"user","time":"2024-12-01T00:00:00.000Z","data":"hello"}]}`, false, nil},
		{"NullAfterValid", `{"message":[{"role":"user","time":0,"data":"hello"},null]}`, false, nil},
		{"OutOfRange", `{"message":[{"time":8640000000000001}]}`, false, nil},
		{"Epoch", `{"message":[{"role":"user","time":0,"data":"hello"}]}`, true, []string{"1970-01-01T00:00:00.000Z"}},
		{"Fraction", `{"message":[{"role":"user","time":1704067200000.75,"data":"hello"}]}`, true, []string{"2024-01-01T00:00:00.000Z"}},
		{"NegativeFraction", `{"message":[{"role":"user","time":-1.9,"data":"hello"}]}`, true, []string{"1969-12-31T23:59:59.999Z"}},
		{"HexString", `{"message":[{"role":"user","time":"0x10","data":"hello"}]}`, true, []string{"1970-01-01T00:00:00.016Z"}},
		{"UpperBound", `{"message":[{"role":"user","time":8640000000000000,"data":"hello"}]}`, true, []string{"+275760-09-13T00:00:00.000Z"}},
		{"NullishDate", `{"message":[{"role":"user","time":null,"data":"hello"}]}`, true, []string{""}},
		{"EmptyLegacySequence", `{"message":""}`, true, nil},
		{"LegacyStringSequence", `{"message":"猫🙈"}`, true, []string{"", ""}},
		{"KoboldMissingActions", `{"savedsettings":{"chatname":"Alice","chatopponent":"Guide"}}`, false, nil},
		{"KoboldObjectActions", `{"savedsettings":{"chatname":"Alice","chatopponent":"Guide"},"actions":{}}`, false, nil},
		{"KoboldNonStringAction", `{"savedsettings":{"chatname":"Alice","chatopponent":"Guide"},"actions":[42]}`, false, nil},
		{"KoboldNullSettings", `{"savedsettings":null,"actions":[]}`, false, nil},
		{"KoboldBadPrompt", `{"savedsettings":{"chatname":"Alice","chatopponent":"Guide"},"actions":[],"prompt":true}`, false, nil},
		{"KoboldEmptyActions", `{"savedsettings":{"chatname":"Alice","chatopponent":"Guide"},"actions":[]}`, true, nil},
		{"KoboldFalsySettings", `{"savedsettings":false,"actions":[]}`, true, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := filepath.Join(h.directories["chats"], tc.name)
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			existing := filepath.Join(dir, "existing.jsonl")
			original := []byte(`{"chat_metadata":{},"user_name":"Existing"}` + "\n")
			if err := os.WriteFile(existing, original, 0600); err != nil {
				t.Fatal(err)
			}
			before := time.Now().Add(-time.Millisecond)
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
			input := tc.data
			if !strings.HasPrefix(tc.name, "Kobold") {
				input = `{"type":"risuChat","data":` + tc.data + "}"
			}
			if _, err = io.WriteString(f, input); err != nil {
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
			entries, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			prior, err := os.ReadFile(existing)
			if err != nil || !bytes.Equal(prior, original) {
				t.Fatalf("existing sibling changed: %q %v", prior, err)
			}
			var files []os.DirEntry
			for _, entry := range entries {
				if entry.Name() != filepath.Base(existing) {
					files = append(files, entry)
				}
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
			rows := bytes.Split(got, []byte{'\n'})
			if len(rows) != 1+len(tc.dates) ||
				string(rows[0]) != `{"chat_metadata":{},"user_name":"unused","character_name":"unused"}` {
				t.Fatalf("stock envelope differs: %q", got)
			}
			for i, want := range tc.dates {
				var row struct {
					Name    string `json:"name"`
					IsUser  bool   `json:"is_user"`
					Date    string `json:"send_date"`
					Message string `json:"mes"`
				}
				if err := json.Unmarshal(rows[i+1], &row); err != nil {
					t.Fatal(err)
				}
				if tc.name == "LegacyStringSequence" {
					if row.IsUser || row.Name != tc.name || row.Message != "" {
						t.Fatalf("unexpected primitive row: %+v", row)
					}
				} else if !row.IsUser || row.Name != "Alice" || row.Message != "hello" {
					t.Fatalf("unexpected normal row: %+v", row)
				}
				if want != "" && row.Date != want {
					t.Fatalf("date got %q, want %q", row.Date, want)
				}
				if want == "" {
					parsed, err := time.Parse(time.RFC3339Nano, row.Date)
					if err != nil || parsed.Before(before) || parsed.After(time.Now()) {
						t.Fatalf("not a current date fallback: %q (%v)", row.Date, err)
					}
				}
			}
		})
	}
}
