package commandline

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A launcher can be replaced without moving its configuration or shared data.
// The first launcher knows a relative config filename; the second, started
// from elsewhere, uses its absolute path. Neither may create local state.
func TestExternalDataRootReopensFromAnotherWorkingDirectory(t *testing.T) {
	testExternalRootHandoff(t, "", false, false)
}

// Set GOTAVERN_STOCK_191 to a local stock checkout with locked node_modules.
// Only the startup parser is invoked; neither a listener nor a browser starts.
func TestStock191ExternalDataRootParserHandoff(t *testing.T) {
	stock := os.Getenv("GOTAVERN_STOCK_191")
	if stock == "" {
		t.Skip("set GOTAVERN_STOCK_191 for stock parser handoff")
	}
	stock, err := filepath.Abs(stock)
	if err != nil {
		t.Fatal(err)
	}
	const pin = "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"
	for _, check := range []struct {
		args []string
		want string
	}{
		{[]string{"rev-parse", "HEAD"}, pin},
		{[]string{"status", "--porcelain", "--untracked-files=no", "--", "src", "default", "package.json", "package-lock.json"}, ""},
	} {
		out, err := exec.Command("git", append([]string{"-C", stock}, check.args...)...).CombinedOutput()
		if err != nil || strings.TrimSpace(string(out)) != check.want {
			t.Fatalf("stock checkout %v: %s (%v)", check.args, out, err)
		}
	}
	t.Run("stock-then-Go", func(t *testing.T) { testExternalRootHandoff(t, stock, true, false) })
	t.Run("Go-then-stock", func(t *testing.T) { testExternalRootHandoff(t, stock, false, true) })
}

func testExternalRootHandoff(t *testing.T, stock string, firstStock, secondStock bool) {
	t.Helper()
	t.Setenv("SILLYTAVERN_DATAROOT", "") // the empty env value is itself an override
	if err := os.Unsetenv("SILLYTAVERN_DATAROOT"); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	a, b, install := filepath.Join(root, "first launcher"), filepath.Join(root, "second launcher"), filepath.Join(root, "server")
	localCfg := filepath.Join("选项", "server.yaml")
	cfg := filepath.Join(a, localCfg)
	data := filepath.Join(root, "资料 external")
	for _, d := range []string{filepath.Dir(cfg), b, install} {
		if err := os.MkdirAll(d, 0755); err != nil {
			t.Fatal(err)
		}
	}
	defaults, err := os.ReadFile(filepath.Join("..", "..", "upstream", "default", "config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Count(defaults, []byte("dataRoot: ./data")) != 1 {
		t.Fatal("default dataRoot changed")
	}
	quoted, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	wantConfig := bytes.Replace(defaults, []byte("dataRoot: ./data"), append([]byte("dataRoot: "), quoted...), 1)
	if err = os.WriteFile(cfg, wantConfig, 0600); err != nil {
		t.Fatal(err)
	}
	marker := []byte("saved before changing launcher\n")
	for i, step := range []struct {
		cwd, config string
		node        bool
	}{{a, localCfg, firstStock}, {b, cfg, secondStock}} {
		var file, used string
		if step.node {
			const worker = `import {pathToFileURL} from 'node:url'; import path from 'node:path';
const [stock,config] = process.argv.slice(1);
for(const k of Object.keys(process.env)) if(k.startsWith('SILLYTAVERN_')) delete process.env[k];
process.argv=[process.execPath,path.join(stock,'server.js'),'--configPath',config];
console.log=()=>{}; const {CommandLineParser}=await import(pathToFileURL(path.join(stock,'src','command-line.js')).href);
const opts=new CommandLineParser().parse(process.argv);
process.stdout.write(JSON.stringify([path.resolve(opts.configPath),path.resolve(stock,opts.dataRoot)]));`
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			cmd := exec.CommandContext(ctx, "node", "--input-type=module", "-e", worker, stock, step.config)
			cmd.Dir = step.cwd
			var stderr bytes.Buffer
			cmd.Stderr = &stderr
			out, err := cmd.Output()
			cancel()
			if err != nil {
				t.Fatalf("stock parse: %v: %s", err, stderr.String())
			}
			var paths [2]string
			if err = json.Unmarshal(out, &paths); err != nil {
				t.Fatalf("stock response %q: %v", out, err)
			}
			file, used = paths[0], paths[1]
		} else {
			result, err := ResolvePaths(ResolveOptions{WorkingDirectory: step.cwd, ServerDirectory: install, Args: []string{"--configPath", step.config}})
			if err != nil {
				t.Fatal(err)
			}
			file, used = result.ConfigFile, result.RuntimeDataRoot
		}
		if file != cfg || used != data {
			t.Fatalf("launch %d: config=%q, data=%q; want %q, %q", i, file, used, cfg, data)
		}
		got, err := os.ReadFile(cfg)
		if err != nil || !bytes.Equal(got, wantConfig) {
			t.Fatalf("launch %d changed config: %v", i, err)
		}
		path := filepath.Join(used, "handoff.txt")
		if i == 0 {
			if err := os.WriteFile(path, marker, 0600); err != nil {
				t.Fatal(err)
			}
		} else if got, err := os.ReadFile(path); err != nil || !bytes.Equal(got, marker) {
			t.Fatalf("launch %d lost marker: %q %v", i, got, err)
		}
		for _, dir := range []string{a, b, install} {
			for _, name := range []string{"data", "config.yaml"} {
				if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
					t.Fatalf("unexpected default state %s/%s: %v", dir, name, err)
				}
			}
		}
	}
}
