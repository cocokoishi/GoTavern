package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestOrdinaryOwnedSettingsSnapshotLifecycle(t *testing.T) {
	type step struct {
		Status      int
		ContentType string
		Body        any
	}
	for v, c := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline                               struct{ Version, Commit string }
				A, B                                   json.RawMessage
				Saved, Made, Loaded, Changed, Restored step
				List                                   struct {
					Status                   int
					Size                     int64
					ContentType, NamePattern string
				}
				Read struct {
					Status                int
					ContentType, Settings string
				}
				SavedBytes string
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "settings-snapshots-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != v || f.Baseline.Commit != c || f.List.NamePattern != "settings_default-user_<timestamp>.json" {
				t.Fatal("incorrect snapshot fixture")
			}
			root, install := t.TempDir(), t.TempDir()
			acct := dataMaidFixtureAccount{Handle: "default-user", Name: "Fixture", Admin: true}
			writeDataMaidAccount(t, root, acct, "")
			if _, err := startup.EnsureDirectories(install, root, []string{acct.Handle}); err != nil {
				t.Fatal(err)
			}
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: root, CookieSecret: "test-snapshots-owner", AccountsEnabled: true})
			sess := dataMaidLogin(t, h, acct)
			post := func(route, body string, status int, typ string) *httptest.ResponseRecorder {
				t.Helper()
				req := httptest.NewRequest(http.MethodPost, "/api/settings/"+route, strings.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Cookie", sess.cookie)
				req.Header.Set("X-CSRF-Token", sess.token)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if w.Code != status || w.Header().Get("Content-Type") != typ {
					t.Fatalf("%s: got %d %q; want %d %q", route, w.Code, w.Header().Get("Content-Type"), status, typ)
				}
				return w
			}
			compare := func(route, body string, want step) {
				t.Helper()
				res := post(route, body, want.Status, want.ContentType)
				var got any
				if res.Body.Len() > 0 {
					if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
						t.Fatal(err)
					}
				}
				if !reflect.DeepEqual(got, want.Body) {
					t.Fatalf("%s body: got %#v, want %#v", route, got, want.Body)
				}
			}
			disk := func() string {
				b, e := os.ReadFile(filepath.Join(root, acct.Handle, "settings.json"))
				if e != nil {
					t.Fatal(e)
				}
				return string(b)
			}
			compare("save", string(f.A), f.Saved)
			if disk() != f.SavedBytes {
				t.Fatalf("initial save differs from stock: %q vs %q", disk(), f.SavedBytes)
			}
			snapshotPattern := regexp.MustCompile(`^settings_default-user_[0-9]{8}-[0-9]{6}\.json$`)
			listSnapshots := func() map[string]startup.SettingsSnapshot {
				t.Helper()
				ls := post("get-snapshots", "{}", f.List.Status, f.List.ContentType)
				var rows []startup.SettingsSnapshot
				if err := json.Unmarshal(ls.Body.Bytes(), &rows); err != nil {
					t.Fatal(err)
				}
				byName := make(map[string]startup.SettingsSnapshot, len(rows))
				for _, row := range rows {
					if !snapshotPattern.MatchString(row.Name) {
						t.Fatalf("unexpected snapshot name %q", row.Name)
					}
					if _, exists := byName[row.Name]; exists {
						t.Fatalf("duplicate snapshot name %q", row.Name)
					}
					byName[row.Name] = row
				}
				return byName
			}
			backupBytes := func(name string) string {
				t.Helper()
				blob, err := os.ReadFile(filepath.Join(root, acct.Handle, "backups", name))
				if err != nil {
					t.Fatal(err)
				}
				return string(blob)
			}
			before := listSnapshots()
			const clockLayout = "20060102-150405"
			prefix := startup.SettingsSnapshotPrefix(acct.Handle)
			second := time.Now().Format(clockLayout)
			autoSaved := false
			for name := range before {
				autoSaved = autoSaved || backupBytes(name) == f.SavedBytes
				key := strings.TrimSuffix(strings.TrimPrefix(name, prefix), ".json")
				if key > second {
					second = key
				}
			}
			if !autoSaved {
				t.Fatal("settings save did not create an autosave containing the saved bytes")
			}
			// Stock and Go both use one-second names. A manual write in the
			// autosave second can overwrite that file. Require a distinct file
			// instead so a successful no-op cannot pass.
			deadline := time.Now().Add(3 * time.Second)
			for now := time.Now(); now.Format(clockLayout) <= second; now = time.Now() {
				if !now.Before(deadline) {
					t.Fatal("snapshot clock did not reach a fresh second")
				}
				time.Sleep(15 * time.Millisecond)
			}
			compare("make-snapshot", "{}", f.Made)
			after := listSnapshots()
			for name := range before {
				if _, exists := after[name]; !exists {
					t.Fatalf("pre-existing snapshot %q disappeared below the retention limit", name)
				}
			}
			var added []startup.SettingsSnapshot
			for name, row := range after {
				if _, exists := before[name]; !exists {
					added = append(added, row)
				}
			}
			if len(added) != 1 {
				t.Fatalf("manual snapshot must add exactly one name; got %v", added)
			}
			item := added[0]
			if item.Size != f.List.Size || item.Date <= 0 || backupBytes(item.Name) != f.SavedBytes {
				t.Fatalf("manual snapshot bytes or metadata differ: %+v", item)
			}
			arg, _ := json.Marshal(map[string]string{"name": item.Name})
			compare("load-snapshot", string(arg), f.Loaded)
			compare("save", string(f.B), f.Changed)
			var changedOnDisk, expectedChange any
			if err := json.Unmarshal([]byte(disk()), &changedOnDisk); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(f.B, &expectedChange); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(changedOnDisk, expectedChange) || disk() == f.SavedBytes {
				t.Fatal("second save differs before restoration")
			}
			compare("restore-snapshot", string(arg), f.Restored)
			if disk() != f.SavedBytes {
				t.Fatal("restored on-disk bytes differ")
			}
			got := post("get", "{}", f.Read.Status, f.Read.ContentType)
			var payload struct{ Settings string }
			if err = json.Unmarshal(got.Body.Bytes(), &payload); err != nil || payload.Settings != f.Read.Settings {
				t.Fatal("restored settings readback differs")
			}
		})
	}
}
