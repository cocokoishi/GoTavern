package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestStockLocalizedSettingsCatalog(t *testing.T) {
	for _, locale := range []string{"en_US", "sv_SE", "zh_CN"} {
		t.Run(locale, func(t *testing.T) {
			type entry struct {
				Name  string
				Value struct{ Label string }
			}
			var f struct {
				Baseline       struct{ Version, Commit string }
				Locale, Raw    string
				LocaleEnv      map[string]string
				World, Presets []string
				Observed       struct {
					Worlds, FileIDs []string
					Entries         []entry
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", "1.19.1", "localized-settings-"+locale+".json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || f.Baseline.Version != "1.19.1" || f.Locale != locale || len(f.World) != 6 || len(f.Presets) != 6 || len(f.Observed.FileIDs) != 6 {
				t.Fatal("invalid stock observation", err)
			}
			for _, key := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
				t.Setenv(key, f.LocaleEnv[key])
			}
			root, install := t.TempDir(), t.TempDir()
			if _, err = startup.EnsureDirectories(install, root, []string{"default-user"}); err != nil {
				t.Fatal(err)
			}
			user := filepath.Join(root, "default-user")
			write := func(path, body string) {
				t.Helper()
				if err := os.WriteFile(filepath.Join(user, path), []byte(body), 0600); err != nil {
					t.Fatal(err)
				}
			}
			write("settings.json", f.Raw)
			for _, name := range f.World {
				write(filepath.Join("worlds", name+".json"), "{\"entries\":{}}")
			}
			for _, name := range f.Presets {
				data, err := json.Marshal(map[string]string{"label": name})
				if err != nil {
					t.Fatal(err)
				}
				write(filepath.Join("OpenAI Settings", name+".json"), string(data))
			}
			h, cookie, token := a19PinAuthenticatedHandler(t, root)
			post := func(route string, dst any) {
				t.Helper()
				r := httptest.NewRequest("POST", route, strings.NewReader("{}"))
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("Cookie", cookie)
				r.Header.Set("X-CSRF-Token", token)
				w := httptest.NewRecorder()
				h.ServeHTTP(w, r)
				if w.Code != 200 {
					t.Fatalf("%s %d", route, w.Code)
				}
				if err = json.Unmarshal(w.Body.Bytes(), dst); err != nil {
					t.Fatal(err)
				}
			}
			for i := 0; i < 2; i++ {
				var cat struct {
					Settings       string
					Worlds         []string `json:"world_names"`
					Names          []string `json:"openai_setting_names"`
					SettingsBodies []string `json:"openai_settings"`
				}
				post("/api/settings/get", &cat)
				if cat.Settings != f.Raw || !reflect.DeepEqual(cat.Worlds, f.Observed.Worlds) || len(cat.Names) != len(cat.SettingsBodies) {
					t.Fatalf("catalog: worlds %v want %v, settings_equal=%t", cat.Worlds, f.Observed.Worlds, cat.Settings == f.Raw)
				}
				entries := []entry{}
				for j, name := range cat.Names {
					var e entry
					e.Name = name
					if err = json.Unmarshal([]byte(cat.SettingsBodies[j]), &e.Value); err != nil {
						t.Fatal(err)
					}
					entries = append(entries, e)
				}
				if !reflect.DeepEqual(entries, f.Observed.Entries) {
					t.Fatalf("presets %v want %v", entries, f.Observed.Entries)
				}
				var list []struct {
					ID string `json:"file_id"`
				}
				post("/api/worldinfo/list", &list)
				var ids []string
				for _, w := range list {
					ids = append(ids, w.ID)
				}
				if !reflect.DeepEqual(ids, f.Observed.FileIDs) {
					t.Fatalf("world IDs %v want %v", ids, f.Observed.FileIDs)
				}
			}
		})
	}
}

// Hosts without a supported observation keep the previous catalog order.
func TestCatalogCollationFallbacks(t *testing.T) {
	for _, tc := range []struct {
		host  string
		names []string
	}{
		{"C.UTF-8", []string{"波浪", "阿尔法"}}, {"POSIX", []string{"Åbo", "Zebra"}},
		{"fr_FR.UTF-8", []string{"Öland", "Aster"}}, {"zh_CN.UTF-8", []string{"波浪", "Aster"}},
	} {
		t.Run(tc.host, func(t *testing.T) {
			t.Setenv("LC_ALL", tc.host)
			t.Setenv("LC_MESSAGES", "sv_SE.UTF-8")
			t.Setenv("LANG", "zh_CN.UTF-8")
			if tag := pinnedCatalogLanguage(tc.names); tag.String() != "en-US" {
				t.Fatalf("%s unexpectedly selected %s", tc.host, tag)
			}
		})
	}
}
