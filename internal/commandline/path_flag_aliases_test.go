package commandline

import (
	"encoding/json"
	"fmt"
	"github.com/cocokoishi/gotavern/upstream"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestStockPathFlagAliases(t *testing.T) {
	var f struct {
		Baseline struct{ Version, Commit string }
		Cases    []struct {
			Form   string
			Args   []string
			Result struct {
				Config, Data string
				Port         int
			}
		}
	}
	fixture, err := os.ReadFile("../../tests/oracle/1.19.1/path-flag-aliases.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(fixture, &f); err != nil || f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || len(f.Cases) != 5 {
		t.Fatal("unexpected stock fixture", err)
	}
	defaults, err := upstream.Assets.ReadFile("generated/default-config.yaml")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range f.Cases {
		t.Run(tc.Form, func(t *testing.T) {
			root := t.TempDir()
			configured := filepath.Join(root, "配置 数据")
			selected := filepath.Join(root, "已有 数据")
			cfg := filepath.Join(root, "我的酒馆 配置.yaml")
			body := strings.Replace(string(defaults), "dataRoot: ./data", "dataRoot: "+strconv.Quote(configured), 1)
			body = strings.Replace(body, "port: 8000", "port: 8123", 1)
			if err := os.WriteFile(cfg, []byte(body), 0600); err != nil {
				t.Fatal(err)
			}
			for _, d := range []string{configured, selected} {
				if err := os.Mkdir(d, 0700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(d, "说明.txt"), []byte("keep me\n"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			var args []string
			for _, a := range tc.Args {
				args = append(args, strings.ReplaceAll(a, "<root>/", root+string(filepath.Separator)))
			}
			for i := 0; i < 2; i++ {
				r, err := ResolveCommandLine(ResolveOptions{Args: args, WorkingDirectory: root, ServerDirectory: root})
				if err != nil {
					t.Fatal(err)
				}
				if r.Paths.ConfigFile != filepath.Join(root, tc.Result.Config) || r.Paths.RuntimeDataRoot != filepath.Join(root, tc.Result.Data) || fmt.Sprint(r.Options.Port) != strconv.Itoa(tc.Result.Port) {
					t.Fatalf("pass %d selected config=%q data=%q port=%v", i, r.Paths.ConfigFile, r.Paths.RuntimeDataRoot, r.Options.Port)
				}
				if r.Paths.ConfigInitialization.Created || r.Paths.ConfigInitialization.Updated {
					t.Fatalf("pass %d changed config", i)
				}
				disk, err := os.ReadFile(cfg)
				if err != nil || string(disk) != body {
					t.Fatal("existing config changed", err)
				}
				for _, d := range []string{configured, selected} {
					disk, err := os.ReadFile(filepath.Join(d, "说明.txt"))
					if err != nil || string(disk) != "keep me\n" {
						t.Fatal("existing data changed", err)
					}
				}
				for _, name := range []string{"config.yaml", "data"} {
					if _, err := os.Stat(filepath.Join(root, name)); !os.IsNotExist(err) {
						t.Fatalf("unexpected default %s: %v", name, err)
					}
				}
			}
		})
	}
}
