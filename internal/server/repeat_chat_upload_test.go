package server

import (
	"bytes"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestStockRepeatSameNamedChatUpload(t *testing.T) {
	var f struct {
		Baseline                       struct{ Version, Commit string }
		Name, Upload, FilenameTemplate string
		DistinctFiles                  int
		Cases                          []struct {
			Raw     string
			Records []map[string]any
		}
	}
	b, err := os.ReadFile("../../tests/oracle/1.19.1/repeat-chat-upload.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(b, &f); err != nil || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || f.Baseline.Version != "1.19.1" || len(f.Cases) != 2 || f.DistinctFiles != 2 || f.Cases[0].Raw == f.Cases[1].Raw {
		t.Fatal("invalid stock capture", err)
	}
	root := t.TempDir()
	if _, err = startup.EnsureDirectories(t.TempDir(), root, []string{"default-user"}); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "_uploads"), 0700); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "default-user", "chats", f.Name)
	if err = os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	h, cookie, token := a19PinAuthenticatedHandler(t, root)
	post := func(route, ct string, b []byte) []byte {
		t.Helper()
		q := httptest.NewRequest("POST", route, bytes.NewReader(b))
		q.Header.Set("Content-Type", ct)
		q.Header.Set("Cookie", cookie)
		q.Header.Set("X-CSRF-Token", token)
		r := httptest.NewRecorder()
		h.ServeHTTP(r, q)
		if r.Code != 200 {
			t.Fatalf("%s: %d %s", route, r.Code, r.Body.String())
		}
		return r.Body.Bytes()
	}
	var names []string
	pattern := regexp.MustCompile("^" + strings.Replace(regexp.QuoteMeta(f.FilenameTemplate), "<local-ms>", humanizedDateTimePattern.String(), 1) + "$")
	for i, c := range f.Cases {
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		for k, v := range map[string]string{"avatar_url": f.Name + ".png", "character_name": f.Name, "user_name": "Visitor", "file_type": "jsonl"} {
			if err = w.WriteField(k, v); err != nil {
				t.Fatal(err)
			}
		}
		part, err := w.CreateFormFile("avatar", f.Upload)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write([]byte(c.Raw)); err != nil {
			t.Fatal(err)
		}
		if err = w.Close(); err != nil {
			t.Fatal(err)
		}
		var reply struct {
			Res       bool
			FileNames []string
		}
		raw := post("/api/chats/import", w.FormDataContentType(), buf.Bytes())
		if err = json.Unmarshal(raw, &reply); err != nil || !reply.Res || len(reply.FileNames) != 1 || !pattern.MatchString(reply.FileNames[0]) {
			t.Fatalf("import reply: %s (%v)", raw, err)
		}
		if i != 0 && names[0] == reply.FileNames[0] {
			t.Fatal("second import replaced first name")
		}
		names = append(names, reply.FileNames[0])
		for cold := 0; cold < 2; cold++ {
			if cold != 0 {
				h, cookie, token = a19PinAuthenticatedHandler(t, root)
			}
			for j, n := range names {
				disk, err := os.ReadFile(filepath.Join(dir, n))
				if err != nil || string(disk) != f.Cases[j].Raw {
					t.Fatalf("disk import %d changed: %v", j, err)
				}
				args, _ := json.Marshal(map[string]string{"avatar_url": f.Name + ".png", "file_name": strings.TrimSuffix(n, ".jsonl")})
				var rows []map[string]any
				if err = json.Unmarshal(post("/api/chats/get", "application/json", args), &rows); err != nil || !reflect.DeepEqual(rows, f.Cases[j].Records) {
					t.Fatalf("get import %d cold %d: %v %v", j, cold, err, rows)
				}
			}
		}
		if i == 0 {
			time.Sleep(20 * time.Millisecond)
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != f.DistinctFiles {
		t.Fatalf("unexpected entries %v %v", entries, err)
	}
}
