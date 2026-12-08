package app

import (
	"bytes"
	"context"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/upstream"
)

func TestUnicodePathAliasesSurviveRealListenerRestart(t *testing.T) {
	root := t.TempDir()
	install := filepath.Join(root, "installation")
	if err := os.Mkdir(install, 0700); err != nil {
		t.Fatal(err)
	}
	data := filepath.Join(root, "已有 数据")
	if err := os.Mkdir(data, 0700); err != nil {
		t.Fatal(err)
	}
	cfg := filepath.Join(root, "我的酒馆 配置.yaml")
	defaults, err := upstream.Assets.ReadFile("generated/default-config.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(cfg, defaults, 0600); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(data, "说明.txt")
	if err = os.WriteFile(marker, []byte("保留\n"), 0600); err != nil {
		t.Fatal(err)
	}
	client := http.Client{Timeout: 5 * time.Second}
	for i := 0; i < 2; i++ {
		args := []string{"--config-path", cfg, "--data-root", data}
		if i == 1 {
			args = []string{"--config-path=" + cfg, "--data-root=" + data}
		}
		args = append(args, "--port", "0", "--listen", "false", "--enableIPv4", "true", "--enableIPv6", "false", "--browserLaunchEnabled", "false", "--heartbeatInterval", "0")
		s, err := Start(StartOptions{Args: args, WorkingDirectory: root, InstallRoot: install})
		if err != nil {
			t.Fatal(err)
		}
		if len(s.listeners) != 1 {
			t.Fatalf("wanted one loopback listener, got %d", len(s.listeners))
		}
		r, getErr := client.Get("http://" + s.listeners[0].Addr().String() + "/version")
		code := 0
		if getErr == nil {
			code = r.StatusCode
			r.Body.Close()
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = s.Close(ctx)
		cancel()
		if err != nil || getErr != nil || code != 200 {
			t.Fatalf("pass %d close=%v get=%v status=%d", i, err, getErr, code)
		}
		if s.CommandLine.Paths.ConfigFile != cfg || s.CommandLine.Paths.RuntimeDataRoot != data {
			t.Fatal("unexpected active paths")
		}
		if disk, err := os.ReadFile(cfg); err != nil || !bytes.Equal(disk, defaults) {
			t.Fatal("original config changed", err)
		}
		if disk, err := os.ReadFile(marker); err != nil || string(disk) != "保留\n" {
			t.Fatal("existing data changed", err)
		}
		for _, base := range []string{root, install} {
			for _, name := range []string{"config.yaml", "data"} {
				if _, err := os.Stat(filepath.Join(base, name)); !os.IsNotExist(err) {
					t.Fatalf("unexpected %s/%s", base, name)
				}
			}
		}
	}
}
