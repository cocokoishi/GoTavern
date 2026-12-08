package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Full decoded representations must match across encodings on each runtime. For settings,
// only the real user's settings field, not all installed presets, is compared across runtimes.
func TestOrdinaryLocalGzip(t *testing.T) {
	type observed struct {
		Status             int
		ContentType        string
		ContentEncoding    *string
		VaryAcceptEncoding bool
		ProjectionBytes    int
		ProjectionSHA256   string
	}
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var tape struct {
				SchemaVersion int
				Baseline      struct{ Version, Commit string }
				Settings      string
				Observations  map[string]struct {
					Identity, Gzip  observed
					SameDecodedBody bool
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "compression-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(b, &tape); err != nil {
				t.Fatal(err)
			}
			if tape.SchemaVersion != 1 || tape.Baseline.Version != version || tape.Baseline.Commit != commit {
				t.Fatal("incorrect compression fixture baseline")
			}
			origin, cookie, token := startCompressionTestServer(t, tape.Settings)
			client := rawCompressionClient(t)
			defer client.CloseIdleConnections()
			for _, route := range []struct{ key, method, path, body string }{{"script", http.MethodGet, "/script.js", ""}, {"settings", http.MethodPost, "/api/settings/get", "{}"}} {
				entry := tape.Observations[route.key]
				if !entry.SameDecodedBody {
					t.Fatalf("%s: stock encodings did not agree", route.key)
				}
				var plain []byte
				for _, encoding := range []string{"identity", "gzip"} {
					want := entry.Identity
					if encoding == "gzip" {
						want = entry.Gzip
					}
					r := doCompressionRequest(t, client, origin, route.method, route.path, map[string]string{"Accept-Encoding": encoding, "Cookie": cookie, "X-CSRF-Token": token, "Content-Type": "application/json"}, route.body)
					enc := r.header.Get("Content-Encoding")
					expected := ""
					if want.ContentEncoding != nil {
						expected = *want.ContentEncoding
					}
					vary := false
					for _, v := range strings.Split(strings.Join(r.header.Values("Vary"), ","), ",") {
						if strings.EqualFold(strings.TrimSpace(v), "Accept-Encoding") {
							vary = true
						}
					}
					if want.Status != 200 || r.status != want.Status || r.header.Get("Content-Type") != want.ContentType || enc != expected || !want.VaryAcceptEncoding || !vary {
						t.Fatalf("%s %s: unexpected response: %d %v", route.key, encoding, r.status, r.header)
					}
					decoded := decodeCompressedBody(t, enc, r.raw)
					if encoding == "identity" {
						plain = decoded
					} else if !bytes.Equal(plain, decoded) {
						t.Fatalf("%s: gzip changed the decoded representation", route.key)
					}
					projection := decoded
					if route.key == "settings" {
						var payload struct{ Settings string }
						if err := json.Unmarshal(decoded, &payload); err != nil {
							t.Fatal(err)
						}
						projection = []byte(payload.Settings)
					}
					if len(projection) != want.ProjectionBytes || compressionSha256Hex(projection) != want.ProjectionSHA256 {
						t.Fatalf("%s %s: decoded projection differs from stock", route.key, encoding)
					}
				}
			}
		})
	}
}
