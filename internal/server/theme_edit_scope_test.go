package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestPinnedThemeEditReopen(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			data, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "theme-edit.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Version, Pin string
				Steps        []struct {
					Input                  json.RawMessage
					SaveStatus, ReadStatus int
					SaveBody, Raw          string
					Matches                []map[string]any
				}
			}
			if err := json.Unmarshal(data, &f); err != nil {
				t.Fatal(err)
			}
			if f.Version != version || f.Pin != pin || len(f.Steps) != 2 {
				t.Fatal("unexpected fixture identity or steps")
			}
			s := newMetadataCacheTestServer(t)
			s.writeUserFile(t, "root", "settings.json", "{}")
			for i, step := range f.Steps {
				res := s.request(t, http.MethodPost, "/api/themes/save", step.Input)
				if res.Code != step.SaveStatus || res.Body.String() != step.SaveBody {
					t.Fatalf("save[%d] = %d %q", i, res.Code, res.Body.String())
				}
				read := s.request(t, http.MethodPost, "/api/settings/get", map[string]any{})
				if read.Code != step.ReadStatus {
					t.Fatalf("read[%d] = %d", i, read.Code)
				}
				var settings struct{ Themes []map[string]any }
				if err := json.Unmarshal(read.Body.Bytes(), &settings); err != nil {
					t.Fatal(err)
				}
				var matches []map[string]any
				for _, theme := range settings.Themes {
					if theme["name"] == "Evening Paper" {
						matches = append(matches, theme)
					}
				}
				if !reflect.DeepEqual(matches, step.Matches) {
					t.Fatalf("visible theme[%d] = %#v; want %#v", i, matches, step.Matches)
				}
				raw, err := os.ReadFile(filepath.Join(s.directories["themes"], "Evening Paper.json"))
				if err != nil || string(raw) != step.Raw {
					t.Fatalf("file[%d] = %q, err=%v", i, raw, err)
				}
			}
		})
	}
}
