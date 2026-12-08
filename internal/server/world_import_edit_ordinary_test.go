package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestWorldImportEditPreservesOtherEntries(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion                                     int
				Baseline                                          struct{ Version, Commit string }
				Name, Original, Adjacent, ExactImport, EditedDisk string
				Consumed                                          bool
				Imported, InitialRead, Edited, Reopened           any
				Updated                                           json.RawMessage
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "world-import-edit.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || f.Name != "Tea Garden" {
				t.Fatal("unexpected world import capture")
			}
			root := t.TempDir()
			// Normal startup creates the multer staging directory; this handler-only test must supply it.
			if err := os.Mkdir(filepath.Join(root, "_uploads"), 0700); err != nil {
				t.Fatal(err)
			}
			worlds := filepath.Join(root, "default-user", "worlds")
			if err := os.MkdirAll(worlds, 0700); err != nil {
				t.Fatal(err)
			}
			adjacent := filepath.Join(worlds, "Island.json")
			if err := os.WriteFile(adjacent, []byte(f.Adjacent), 0600); err != nil {
				t.Fatal(err)
			}
			file := filepath.Join(worlds, f.Name+".json")
			opts := HTTPHandlerOptions{InstallRoot: t.TempDir(), DataRoot: root, DisableCSRF: true}
			h := NewHTTPHandlerWithOptions(opts)
			checkFile := func(p, want string) {
				t.Helper()
				b, err := os.ReadFile(p)
				if err != nil || string(b) != want {
					t.Fatalf("unexpected bytes at %s: %v", filepath.Base(p), err)
				}
			}
			check := func(r *httptest.ResponseRecorder, want any) {
				t.Helper()
				var v any
				if err := json.Unmarshal(r.Body.Bytes(), &v); err != nil || r.Code != http.StatusOK || !reflect.DeepEqual(v, want) {
					t.Fatalf("got %d %s, expected %+v", r.Code, r.Body.String(), want)
				}
			}
			content, body := worldInfoMultipartBody(t, nil, f.Name+".json", f.Original)
			req := httptest.NewRequest(http.MethodPost, "/api/worldinfo/import", bytes.NewReader(body))
			req.Header.Set("Content-Type", content)
			r := httptest.NewRecorder()
			h.ServeHTTP(r, req)
			check(r, f.Imported)
			checkFile(file, f.ExactImport)
			if uploads := countWorldInfoUploads(t, filepath.Join(root, "_uploads")); !f.Consumed || (uploads == nil || *uploads != 0) {
				t.Fatal("import left a staged upload")
			}
			post := func(route string, body any, want any) {
				t.Helper()
				b, err := json.Marshal(body)
				if err != nil {
					t.Fatal(err)
				}
				check(postSecretsRoute(t, h, "/api/worldinfo/"+route, string(b)), want)
			}
			name := map[string]string{"name": f.Name}
			post("get", name, f.InitialRead)
			post("edit", map[string]any{"name": f.Name, "data": f.Updated}, f.Edited)
			checkFile(file, f.EditedDisk)
			h = NewHTTPHandlerWithOptions(opts)
			post("get", name, f.Reopened)
			checkFile(adjacent, f.Adjacent)
		})
	}
}
