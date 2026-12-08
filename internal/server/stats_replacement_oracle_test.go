package server

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func TestStatsReplacementRetainsStockFileEncoding(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Tape     []struct {
					Request, Normalized string
					Code                int
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "stats-replacement.json"))
			if err != nil {
				t.Fatal(err)
			}
			if json.Unmarshal(b, &f) != nil || f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Tape) != 2 {
				t.Fatal("unexpected oracle")
			}
			root := t.TempDir()
			if err := os.MkdirAll(filepath.Join(root, "default-user"), 0700); err != nil {
				t.Fatal(err)
			}
			h, cookie, token := a19PinAuthenticatedHandler(t, root)
			post := func(route, body string) *httptest.ResponseRecorder {
				r := httptest.NewRequest("POST", "/api/stats/"+route, bytes.NewBufferString(body))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Cookie", cookie)
				r.Header.Set("X-CSRF-Token", token)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, r)
				return w
			}
			file := filepath.Join(root, "default-user", "stats.json")
			for i, step := range f.Tape {
				lo := time.Now().UnixMilli()
				w := post("update", step.Request)
				hi := time.Now().UnixMilli()
				if w.Code != 200 || w.Code != step.Code {
					t.Fatalf("update %d: %d", i, w.Code)
				}
				disk, err := os.ReadFile(file)
				if err != nil {
					t.Fatal(err)
				}
				var stamp struct{ Timestamp int64 }
				if json.Unmarshal(disk, &stamp) != nil || stamp.Timestamp < lo || stamp.Timestamp > hi {
					t.Fatalf("update %d: invalid server timestamp", i)
				}
				norm := bytes.Replace(disk, []byte(`"timestamp":`+strconv.FormatInt(stamp.Timestamp, 10)), []byte(`"timestamp":"<server-ms>"`), 1)
				if string(norm) != step.Normalized {
					t.Fatalf("update %d encoding differs: got %s; want %s", i, norm, step.Normalized)
				}
				w = post("get", "{}")
				if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), disk) {
					t.Fatalf("readback %d: %d %s vs %s", i, w.Code, w.Body.Bytes(), disk)
				}
			}
			h, cookie, token = a19PinAuthenticatedHandler(t, root)
			w := post("get", "{}")
			disk, err := os.ReadFile(file)
			if err != nil || w.Code != 200 || !bytes.Equal(w.Body.Bytes(), disk) {
				t.Fatal("fresh handler did not reopen persisted replacement")
			}
		})
	}
}
