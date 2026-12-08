package server

import (
	"bytes"
	"encoding/json"
	"github.com/cocokoishi/gotavern/internal/startup"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestOrdinaryBackgroundFolderPickerMatchesStock(t *testing.T) {
	for v, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(v, func(t *testing.T) {
			var f struct {
				Baseline  struct{ Version, Commit string }
				Documents []json.RawMessage
				Cases     []struct {
					Phase   string
					Doc     *int
					Results []any
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", v, "background-folder-picker.json"))
			if err != nil {
				t.Fatal(err)
			}
			if json.Unmarshal(b, &f) != nil || f.Baseline.Version != v || f.Baseline.Commit != pin || len(f.Documents) != 2 || len(f.Cases) != 4 {
				t.Fatal("wrong evidence inventory")
			}
			root := t.TempDir()
			h, cookie, token := a19PinAuthenticatedHandler(t, root)
			dirs, err := startup.DirectoriesForUser(root, "default-user")
			if err != nil {
				t.Fatal(err)
			}
			index := filepath.Join(dirs["root"], "image-metadata.json")
			if err = os.MkdirAll(filepath.Dir(index), 0700); err != nil {
				t.Fatal(err)
			}
			var before []byte
			for i, c := range f.Cases {
				if c.Phase != []string{"new", "assigned", "repeat", "reopened-after-edit"}[i] || len(c.Results) != 2 {
					t.Fatal("unexpected case")
				}
				if i == 1 || i == 3 {
					doc := map[int]int{1: 0, 3: 1}[i]
					if c.Doc == nil || *c.Doc != doc {
						t.Fatal("wrong seed document")
					}
					before = append(append([]byte{}, f.Documents[doc]...), '\n')
					if err = os.WriteFile(index, before, 0600); err != nil {
						t.Fatal(err)
					}
				}
				for k, route := range []string{"/api/backgrounds/folders", "/api/image-metadata/folders/get"} {
					req := httptest.NewRequest("POST", route, strings.NewReader("{}"))
					req.Header.Set("Content-Type", "application/json")
					req.Header.Set("Cookie", cookie)
					req.Header.Set("X-CSRF-Token", token)
					w := httptest.NewRecorder()
					h.ServeHTTP(w, req)
					var got any
					if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, c.Results[k]) {
						t.Fatalf("%s %s: %d got %s expected %v", c.Phase, route, w.Code, w.Body.Bytes(), c.Results[k])
					}
					b, err := os.ReadFile(index)
					if before == nil {
						if !os.IsNotExist(err) {
							t.Fatalf("missing index was touched: %v", err)
						}
					} else if err != nil || !bytes.Equal(b, before) {
						t.Fatalf("%s changed index: %v", c.Phase, err)
					}
				}
			}
		})
	}
}
