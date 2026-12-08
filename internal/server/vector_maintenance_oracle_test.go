package server

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// Stock filters metadata by threshold separately from its returned hashes. Replay
// both arrays, including the below-threshold survivor after deleting the best hit.
func TestFixedVectorMaintenanceOracle(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "vector-maintenance.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline struct{ Version, Commit string }
				Steps    []struct {
					Route  string
					Body   json.RawMessage
					Status int
					Result any
				}
			}
			if err := json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || len(f.Steps) != 8 {
				t.Fatal("wrong stock baseline or incomplete sequence")
			}
			h, cookie, token := newSDRouteHandler(t, t.TempDir(), t.TempDir(), "synthetic-session-key", sdFixtureAccount{Handle: "fixture", Name: "Fixture"})
			for i, s := range f.Steps {
				req := httptest.NewRequest("POST", "/api/vector"+s.Route, bytes.NewReader(s.Body))
				req.Header.Set("Cookie", cookie)
				req.Header.Set("X-CSRF-Token", token)
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				h.ServeHTTP(w, req)
				if w.Code != s.Status {
					t.Fatalf("step %d %s: code %d body %s", i, s.Route, w.Code, w.Body)
				}
				if s.Result == nil {
					if w.Body.String() != "OK" {
						t.Fatalf("step %d: expected OK, got %s", i, w.Body)
					}
					continue
				}
				var got any
				if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(got, s.Result) {
					t.Fatalf("step %d %s: got %#v; stock %#v", i, s.Route, got, s.Result)
				}
			}
		})
	}
}
