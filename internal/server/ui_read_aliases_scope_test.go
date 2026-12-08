package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestStockUIReadAliases(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "ui-read-aliases.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Version, Pin string
				Results      []struct {
					Method, Route, Location string
					Status                  int
				}
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Pin != pin || f.Version != version || len(f.Results) != 4 {
				t.Fatal("unexpected scoped fixture")
			}
			s := newMetadataCacheTestServer(t)
			for _, c := range f.Results {
				t.Run(c.Route, func(t *testing.T) {
					r := s.request(t, c.Method, c.Route, nil)
					if r.Code != c.Status || r.Header().Get("Location") != c.Location {
						t.Fatalf("got %d %q; want %d %q", r.Code, r.Header().Get("Location"), c.Status, c.Location)
					}
				})
			}
		})
	}
}
