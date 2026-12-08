package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestOrdinaryChatRenameReopen(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				SchemaVersion                                                     int
				Baseline                                                          struct{ Version, Commit string }
				Old, Renamed, Neighbor, Original, Unrelated, After, NeighborAfter string
				OldExists                                                         bool
				RenameRequest                                                     json.RawMessage
				Before, Result, Reopened, NeighborRows                            any
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "chat-rename-reopen.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.SchemaVersion != 1 || f.Baseline.Version != version || f.Baseline.Commit != commit || f.Old != "Morning" || f.Renamed != "Tea Break" || f.Neighbor != "Evening" {
				t.Fatal("unexpected oracle identity")
			}
			root := t.TempDir()
			folder := filepath.Join(root, "default-user", "chats", "Alice")
			if err := os.MkdirAll(folder, 0700); err != nil {
				t.Fatal(err)
			}
			file := func(n string) string { return filepath.Join(folder, n+".jsonl") }
			for n, body := range map[string]string{f.Old: f.Original, f.Neighbor: f.Unrelated} {
				if err := os.WriteFile(file(n), []byte(body), 0600); err != nil {
					t.Fatal(err)
				}
			}
			opts := HTTPHandlerOptions{InstallRoot: t.TempDir(), DataRoot: root, DisableCSRF: true}
			handler := NewHTTPHandlerWithOptions(opts)
			check := func(route string, request any, want any) {
				t.Helper()
				body, err := json.Marshal(request)
				if err != nil {
					t.Fatal(err)
				}
				r := postSecretsRoute(t, handler, route, string(body))
				var got any
				if err := json.Unmarshal(r.Body.Bytes(), &got); err != nil || r.Code != http.StatusOK || !reflect.DeepEqual(got, want) {
					t.Fatalf("%s: got %d %s vs stock %+v (%v)", route, r.Code, r.Body.String(), want, err)
				}
			}
			read := func(n string, want any) {
				t.Helper()
				check("/api/chats/get", map[string]string{"avatar_url": "Alice.png", "file_name": n}, want)
			}
			read(f.Old, f.Before)
			check("/api/chats/rename", f.RenameRequest, f.Result)
			handler = NewHTTPHandlerWithOptions(opts)
			read(f.Renamed, f.Reopened)
			read(f.Neighbor, f.NeighborRows)
			for n, want := range map[string]string{f.Renamed: f.After, f.Neighbor: f.NeighborAfter} {
				b, err := os.ReadFile(file(n))
				if err != nil || string(b) != want {
					t.Fatalf("JSONL differs from stock: %s: %v", n, err)
				}
			}
			if _, err := os.Stat(file(f.Old)); !os.IsNotExist(err) || f.OldExists {
				t.Fatalf("stale old chat name: %v", err)
			}
		})
	}
}
