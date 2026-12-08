package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestStockImportedGalleryChronology(t *testing.T) {
	var f struct {
		Baseline    struct{ Version, Commit string }
		Folder, PNG string
		Files       [][]json.RawMessage
		Steps       []struct {
			Phase string
			Body  json.RawMessage
			List  []string
		}
	}
	raw, err := os.ReadFile("../../tests/oracle/1.19.1/gallery-import-order.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &f); err != nil || f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || f.Folder != "Afternoon album" || len(f.Files) != 3 || len(f.Steps) != 9 {
		t.Fatal("invalid stock observations", err)
	}
	png, err := base64.StdEncoding.DecodeString(f.PNG)
	if err != nil {
		t.Fatal(err)
	}
	root, install := t.TempDir(), t.TempDir()
	if _, err = startup.EnsureDirectories(install, root, []string{"default-user"}); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "default-user", "user", "images", f.Folder)
	if err = os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	stamp := func(name string, micros int64) {
		t.Helper()
		tm := time.Unix(1700000000, micros*1000)
		if err := os.Chtimes(filepath.Join(dir, name), tm, tm); err != nil {
			t.Fatal(err)
		}
	}
	names := []string{"Amber.png", "Cedar.png", "Blue.png"}
	for i, pair := range f.Files {
		var name string
		var micros int64
		if len(pair) != 2 || json.Unmarshal(pair[0], &name) != nil || name != names[i] || json.Unmarshal(pair[1], &micros) != nil {
			t.Fatal("bad file observation")
		}
		if err = os.WriteFile(filepath.Join(dir, name), png, 0600); err != nil {
			t.Fatal(err)
		}
		stamp(name, micros)
	}
	h, cookie, token := a19PinAuthenticatedHandler(t, root)
	for i, s := range f.Steps {
		if s.Phase != []string{"imported", "touched", "equal-times"}[i/3] {
			t.Fatal("bad fixture sequence")
		}
		if i == 6 {
			for _, name := range names {
				stamp(name, 500)
			}
		}
		if i == 3 {
			stamp("Cedar.png", 950)
			h, cookie, token = a19PinAuthenticatedHandler(t, root)
		}
		r := httptest.NewRequest("POST", "/api/images/list", bytes.NewReader(s.Body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Cookie", cookie)
		r.Header.Set("X-CSRF-Token", token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		var got []string
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, s.List) {
			t.Fatalf("step %d got %d %q want %v", i, w.Code, w.Body.String(), s.List)
		}
	}
	for _, name := range names {
		disk, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || !bytes.Equal(png, disk) {
			t.Fatalf("gallery changed %s (%v)", name, err)
		}
	}
}
