package localcompletion_test

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"github.com/cocokoishi/gotavern/internal/server"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/outbound"
	"github.com/cocokoishi/gotavern/upstream"
)

// A non-forwarding fixture proxy is the only destination the production
// transport can dial: even an unexpected target is rejected here, never relayed.
func TestGenericCompletionWireMatchesActiveLoopbackCapture(t *testing.T) {
	if outbound.TransportMode() != "production" {
		t.Fatal("fixture specifically exercises the production HTTP client; wire-exact bypasses proxy containment")
	}
	var f struct {
		Baseline        struct{ Version, Commit string }
		Input           json.RawMessage
		PeerSuccessJSON string
		Cases           []struct {
			Name     string
			Provider struct{ Method, Path, ContentType, Body string }
			Reply    json.RawMessage
		}
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", upstream.SillyTavernVersion, "loopback-json-completion.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Baseline.Version != upstream.SillyTavernVersion || f.Baseline.Commit != upstream.SillyTavernCommit || len(f.Cases) != 3 {
		t.Fatal("wrong or incomplete upstream capture")
	}
	for i, tc := range f.Cases {
		if tc.Name != []string{"plain", "gzip", "busy"}[i] {
			t.Fatalf("unexpected case: %q", tc.Name)
		}
		t.Run(tc.Name, func(t *testing.T) {
			dataRoot := t.TempDir()
			if err := os.MkdirAll(filepath.Join(dataRoot, "default-user", "backups"), 0755); err != nil {
				t.Fatal(err)
			}
			handler := server.NewHTTPHandlerWithOptions(server.HTTPHandlerOptions{InstallRoot: dataRoot, DataRoot: dataRoot, DisableCSRF: true})
			// No DNS is needed. Both the application's destination AND the
			// forced proxy use the same numeric fixture host. The proxy never forwards.
			var origin string
			seen := make(chan string, 1)
			peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.String() != origin+"/v1/completions" || r.Method != tc.Provider.Method || r.URL.Path != tc.Provider.Path || r.Header.Get("Content-Type") != tc.Provider.ContentType || r.Header.Get("Authorization") != "" {
					http.Error(w, "request is not for this fixture", http.StatusBadRequest)
					t.Errorf("unexpected fixture request %s %s", r.Method, r.URL)
					return
				}
				body, e := io.ReadAll(r.Body)
				if e != nil {
					t.Error(e)
					return
				}
				seen <- string(body)
				w.Header().Set("Content-Type", "application/json")
				switch tc.Name {
				case "busy":
					w.WriteHeader(429)
					io.WriteString(w, `{"error":"busy"}`)
				case "gzip":
					w.Header().Set("Content-Encoding", "gzip")
					z := gzip.NewWriter(w)
					io.WriteString(z, f.PeerSuccessJSON)
					if e = z.Close(); e != nil {
						t.Error(e)
					}
				default:
					io.WriteString(w, f.PeerSuccessJSON)
				}
			}))
			defer peer.Close()
			origin = peer.URL
			if !strings.HasPrefix(origin, "http://127.0.0.1:") {
				t.Fatal("non-loopback peer")
			}
			if e := outbound.ConfigureRequestProxy(true, origin, nil); e != nil {
				t.Fatal(e)
			}
			defer outbound.ConfigureRequestProxy(false, "", nil)
			var input bytes.Buffer
			if err := json.Compact(&input, f.Input); err != nil {
				t.Fatal(err)
			}
			body := strings.TrimSuffix(input.String(), "}") + fmt.Sprintf(`,"api_server":%q}`, origin+"/v1")
			res := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/backends/text-completions/generate", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusOK || !sameJSON(t, res.Body.Bytes(), tc.Reply) {
				t.Fatalf("got %d %s, want %s", res.Code, res.Body.Bytes(), tc.Reply)
			}
			select {
			case got := <-seen:
				if got != tc.Provider.Body {
					t.Fatalf("wire body %q; want %q", got, tc.Provider.Body)
				}
			default:
				t.Fatal("no fixture request")
			}
		})
	}
}

func sameJSON(t *testing.T, a, b []byte) bool {
	t.Helper()
	var av, bv any
	if err := json.Unmarshal(a, &av); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &bv); err != nil {
		t.Fatal(err)
	}
	return reflect.DeepEqual(av, bv)
}
