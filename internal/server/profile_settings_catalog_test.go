package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestTwoProfilesReadTheirOwnSettingsCatalogAfterOfflineEdit(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			type result struct {
				Settings string
				Themes   []map[string]any
			}
			var f struct {
				Baseline  struct{ Version, Commit string }
				Revisions []struct {
					Handle, Settings string
					Theme            json.RawMessage
				}
				Cases []struct {
					Handle string
					Result result
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "profile-settings-catalog.json"))
			if err != nil {
				t.Fatal(err)
			}
			if json.Unmarshal(b, &f) != nil || f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Revisions) != 3 || len(f.Cases) != 5 {
				t.Fatal("unexpected oracle")
			}
			h := newResetSaveProbeHarness(t) // creates fresh local accounts and obtains valid sessions; no reset is performed.
			paths := func(handle string) []string {
				return []string{filepath.Join(h.directories[handle]["root"], "settings.json"), filepath.Join(h.directories[handle]["themes"], "Evening 夜.json")}
			}
			plant := func(i int) {
				t.Helper()
				r := f.Revisions[i]
				if r.Handle != []string{probeHandleAlpha, probeHandleBeta, probeHandleAlpha}[i] {
					t.Fatal("unexpected profile")
				}
				p := paths(r.Handle)
				var theme bytes.Buffer
				if err := json.Indent(&theme, r.Theme, "", "  "); err != nil {
					t.Fatal(err)
				}
				for j, data := range [][]byte{[]byte(r.Settings), append(theme.Bytes(), '\n')} {
					if err := os.WriteFile(p[j], data, 0600); err != nil {
						t.Fatal(err)
					}
				}
			}
			snapshot := func() []string {
				t.Helper()
				var v []string
				for _, h := range []string{probeHandleAlpha, probeHandleBeta} {
					for _, p := range paths(h) {
						b, err := os.ReadFile(p)
						if err != nil {
							t.Fatal(err)
						}
						v = append(v, string(b))
					}
				}
				return v
			}
			plant(0)
			plant(1)
			for i, c := range f.Cases {
				if c.Handle != []string{probeHandleAlpha, probeHandleBeta, probeHandleAlpha, probeHandleBeta, probeHandleAlpha}[i] {
					t.Fatal("unexpected case")
				}
				if i == 2 {
					plant(2)
				}
				before := snapshot()
				w := h.post(c.Handle, "/api/settings/get", []byte("{}"))
				var got result
				if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || !reflect.DeepEqual(got, c.Result) {
					t.Fatalf("read %d (%s): %d got %+v want %+v", i, c.Handle, w.Code, got, c.Result)
				}
				if !reflect.DeepEqual(before, snapshot()) {
					t.Fatalf("read %d altered persisted preferences or theme", i)
				}
			}
		})
	}
}
