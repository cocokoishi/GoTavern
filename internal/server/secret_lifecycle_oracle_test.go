package server

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// All fixture values, stores and handlers are synthetic; use no provider or socket.
func TestSyntheticSecretLifecycleAgainstStock(t *testing.T) {
	for ver, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(ver, func(t *testing.T) {
			var f struct {
				Baseline struct{ Version, Commit string }
				Key      string
				Steps    []struct {
					Route, Disk string
					Request     json.RawMessage
					Status      int
					Observed    any
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", ver, "secret-lifecycle.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			routes := []string{"/read", "/write", "/read", "/write", "/read", "/delete", "/read", "/delete", "/read"}
			if len(f.Steps) != len(routes) || f.Key != "api_key_generic" || f.Baseline.Version != ver || f.Baseline.Commit != commit {
				t.Fatal("wrong stock recording")
			}
			root := t.TempDir()
			user := filepath.Join(root, "default-user")
			if err = os.Mkdir(user, 0700); err != nil {
				t.Fatal(err)
			}
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: root, DataRoot: root, DisableCSRF: true, AllowKeysExposure: false})
			var ids []string
			rewrite := func(text string, toReal bool) string {
				for i, id := range ids {
					marker := fmt.Sprintf("$ID%d", i+1)
					if toReal {
						text = strings.ReplaceAll(text, marker, id)
					} else {
						text = strings.ReplaceAll(text, id, marker)
					}
				}
				return text
			}
			for i, s := range f.Steps {
				if s.Route != routes[i] {
					t.Fatalf("unexpected step %d", i)
				}
				r := postSecretsRoute(t, handler, "/api/secrets"+s.Route, rewrite(string(s.Request), true))
				if r.Code != s.Status {
					t.Fatalf("step %d status %d, want %d", i, r.Code, s.Status)
				}
				var got any
				switch s.Route {
				case "/write":
					var result struct{ ID string }
					if err = json.Unmarshal(r.Body.Bytes(), &result); err != nil {
						t.Fatal(err)
					}
					if result.ID == "" || secretUUIDPattern.FindString(result.ID) != result.ID {
						t.Fatalf("invalid generated id: %q", result.ID)
					}
					for _, previous := range ids {
						if result.ID == previous {
							t.Fatal("duplicate generated id")
						}
					}
					ids = append(ids, result.ID)
					if err = json.Unmarshal([]byte(rewrite(r.Body.String(), false)), &got); err != nil {
						t.Fatal(err)
					}
				case "/read":
					var state map[string]any
					if err = json.Unmarshal([]byte(rewrite(r.Body.String(), false)), &state); err != nil {
						t.Fatal(err)
					}
					var ok bool
					if got, ok = state[f.Key]; !ok {
						t.Fatal("missing synthetic slot")
					}
					if strings.Contains(r.Body.String(), "NOT-A-CREDENTIAL") {
						t.Fatalf("step %d exposed a plaintext placeholder", i)
					}
				case "/delete":
					if r.Body.Len() != 0 {
						t.Fatalf("unexpected body on delete %d", i)
					}
				}
				if !reflect.DeepEqual(got, s.Observed) {
					t.Fatalf("step %d: state %v, stock %v", i, got, s.Observed)
				}
				disk, err := os.ReadFile(filepath.Join(user, "secrets.json"))
				if err != nil {
					t.Fatal(err)
				}
				if rewrite(string(disk), false) != s.Disk {
					t.Fatalf("step %d: synthetic store differs from stock", i)
				}
			}
		})
	}
}
