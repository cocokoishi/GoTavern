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
					Status, Size             int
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
			compare("make-snapshot", "{}", f.Made)
			ls := post("get-snapshots", "{}", f.List.Status, f.List.ContentType)
			var rows []struct {
				Name string
				Date float64
				Size int
			}
			if err := json.Unmarshal(ls.Body.Bytes(), &rows); err != nil {
				t.Fatal(err)
			}
			var own []string
			for _, row := range rows {
				if !regexp.MustCompile(`^settings_default-user_[0-9]{8}-[0-9]{6}\.json$`).MatchString(row.Name) {
					t.Fatalf("unexpected snapshot name %q", row.Name)
				}
				blob, e := os.ReadFile(filepath.Join(root, acct.Handle, "backups", row.Name))
				if e != nil {
					t.Fatal(e)
				}
				if string(blob) == f.SavedBytes {
					if row.Size != f.List.Size || row.Date <= 0 {
						t.Fatalf("snapshot list item: %+v", row)
					}
					own = append(own, row.Name)
				}
			}
			if len(own) != 1 {
				t.Fatalf("expected one matching snapshot; got %v", own)
			}
			arg, _ := json.Marshal(map[string]string{"name": own[0]})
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
