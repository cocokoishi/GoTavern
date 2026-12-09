package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestSettingsSaveSeparateLiveCommitAndBackup(t *testing.T) {
	for _, tc := range []struct {
		name, blocked string
		committed     bool
	}{
		{"live settings unavailable", "settings.json", false},
		{"backup directory unavailable", "backups", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := t.TempDir()
			if _, err := startup.EnsureDirectories(t.TempDir(), data, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			user := filepath.Join(data, "default-user")
			filename := filepath.Join(user, "settings.json")
			if err := os.WriteFile(filename, []byte(`{"username":"before"}`), 0600); err != nil {
				t.Fatal(err)
			}
			target := filepath.Join(user, tc.blocked)
			held := target + ".held"
			if err := os.Rename(target, held); err != nil {
				t.Fatal(err)
			}
			if tc.committed {
				if err := os.WriteFile(target, []byte("maintenance"), 0600); err != nil {
					t.Fatal(err)
				}
			} else if err := os.Mkdir(target, 0700); err != nil {
				t.Fatal(err)
			}
			srv := newAccountRuntime(HTTPHandlerOptions{DataRoot: data})
			save := func() *httptest.ResponseRecorder {
				r := httptest.NewRequest(http.MethodPost, "/api/settings/save", strings.NewReader(`{"username":"after"}`))
				w := httptest.NewRecorder()
				srv.serveSettingsSave(w, r)
				return w
			}
			out := save()
			if strings.Contains(out.Body.String(), data) || strings.Contains(out.Body.String(), `"ok"`) {
				t.Fatalf("misleading or path-bearing error: %s", out.Body.String())
			}
			if tc.committed {
				var warning map[string]string
				if out.Code != 200 || json.Unmarshal(out.Body.Bytes(), &warning) != nil {
					t.Fatalf("backup failure: %d %s", out.Code, out.Body.String())
				}
				if warning["code"] == "" {
					t.Fatal("missing backup warning")
				}
				if runtime.GOOS == "linux" && !reflect.DeepEqual(warning, map[string]string{"code": "ENOTDIR", "syscall": "scandir"}) {
					t.Fatalf("warning = %#v", warning)
				}
				b, err := os.ReadFile(filename)
				var live map[string]string
				if err != nil || json.Unmarshal(b, &live) != nil || live["username"] != "after" {
					t.Fatalf("lost live settings: %q, %v", b, err)
				}
			} else {
				if out.Code != 500 {
					t.Fatalf("failed live write: status %d", out.Code)
				}
				b, err := os.ReadFile(held)
				if err != nil || string(b) != `{"username":"before"}` {
					t.Fatalf("damaged original: %s %v", b, err)
				}
				if srv.settingsSaves["default-user"] != nil {
					t.Fatal("failed live write consumed throttle window")
				}
			}
			if err := os.Remove(target); err != nil {
				t.Fatal(err)
			}
			if err := os.Rename(held, target); err != nil {
				t.Fatal(err)
			}
			again := save()
			var success map[string]string
			if again.Code != 200 || json.Unmarshal(again.Body.Bytes(), &success) != nil || !reflect.DeepEqual(success, map[string]string{"result": "ok"}) {
				t.Fatalf("retry: %d %s", again.Code, again.Body.String())
			}
			if s := srv.settingsSaves["default-user"]; s != nil {
				s.timer.Stop()
			}
		})
	}
}
