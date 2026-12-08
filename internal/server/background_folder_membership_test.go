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
)

func TestOrdinaryBackgroundMembershipPersistsAcrossReopens(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			type request struct {
				ID    string   `json:"id"`
				Paths []string `json:"paths"`
			}
			var f struct {
				Baseline struct{ Version, Commit string }
				Asset    string
				Names    []string
				Seed     json.RawMessage
				Steps    []struct {
					Action               string
					Body                 request
					Reply, Index, Picker any
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "background-folder-membership.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			names := []string{"backgrounds/Garden.png", "backgrounds/Meadow.png"}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Steps) != 5 || !reflect.DeepEqual(f.Names, names) {
				t.Fatal("wrong stock observations")
			}
			root := t.TempDir()
			data := filepath.Join(root, "default-user")
			index := filepath.Join(data, "image-metadata.json")
			if err = os.MkdirAll(filepath.Join(data, "backgrounds"), 0700); err != nil {
				t.Fatal(err)
			}
			png, err := base64.StdEncoding.DecodeString(f.Asset)
			if err != nil {
				t.Fatal(err)
			}
			for _, name := range names {
				if err = os.WriteFile(filepath.Join(data, filepath.FromSlash(name)), png, 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err = os.WriteFile(index, f.Seed, 0600); err != nil {
				t.Fatal(err)
			}
			decode := func(b []byte) any {
				t.Helper()
				var val any
				if err := json.Unmarshal(b, &val); err != nil {
					t.Fatal(err)
				}
				return val
			}
			post := func(route string, body any) any {
				t.Helper()
				h, cookie, csrf := a19PinAuthenticatedHandler(t, root)
				raw, err := json.Marshal(body)
				if err != nil {
					t.Fatal(err)
				}
				req := httptest.NewRequest("POST", route, bytes.NewReader(raw))
				req.Header.Set("Cookie", cookie)
				req.Header.Set("X-CSRF-Token", csrf)
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if w.Code != 200 {
					t.Fatalf("%s: %d %s", route, w.Code, w.Body.String())
				}
				return decode(w.Body.Bytes())
			}
			for i, s := range f.Steps {
				requests := []request{{"nature", names}, {"nature", names[:1]}, {"favorites", names[:1]}, {"nature", names[1:]}, {"nature", names[1:]}}
				if s.Action != []string{"assign", "assign", "unassign", "unassign", "unassign"}[i] || !reflect.DeepEqual(s.Body, requests[i]) {
					t.Fatal("unexpected request")
				}
				if got := post("/api/image-metadata/folders/"+s.Action, s.Body); !reflect.DeepEqual(got, s.Reply) {
					t.Fatalf("reply %v want %v", got, s.Reply)
				}
				if got := post("/api/backgrounds/folders", map[string]string{}); !reflect.DeepEqual(got, s.Picker) {
					t.Fatalf("picker after reopen %v want %v", got, s.Picker)
				}
				raw, err := os.ReadFile(index)
				if err != nil {
					t.Fatal(err)
				}
				if got := decode(raw); !reflect.DeepEqual(got, s.Index) {
					t.Fatalf("persisted metadata %v want %v", got, s.Index)
				}
				for _, name := range names {
					raw, err := os.ReadFile(filepath.Join(data, filepath.FromSlash(name)))
					if err != nil || !bytes.Equal(raw, png) {
						t.Fatalf("PNG changed: %s (%v)", name, err)
					}
				}
			}
		})
	}
}
