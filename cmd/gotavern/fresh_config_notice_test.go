package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/internal/app"
)

// Exercise actual CLI streams with an ordinary misconfigured dataRoot that
// fails after config creation but before binding. The first-write notice must
// not disappear when the listener never becomes ready.
func TestFreshConfigCreationNotice(t *testing.T) {
	var f struct {
		Baseline struct{ Version, Commit string }
		Runs     []struct {
			Warnings []string
			SHA256   string
		}
	}
	raw, err := os.ReadFile("../../tests/oracle/1.19.1/fresh-config-notice.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &f); err != nil || f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || len(f.Runs) != 2 || len(f.Runs[0].Warnings) != 1 || len(f.Runs[1].Warnings) != 0 {
		t.Fatal("bad stock fixture", err)
	}
	t.Setenv("GOTAVERN_STARTUP_TRACE", "0")
	root := t.TempDir()
	file := filepath.Join(root, "茶馆 设置.yaml")
	data := filepath.Join(root, "not a directory")
	if err = os.WriteFile(data, []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	var out, stderr bytes.Buffer
	args := []string{"start", "--configPath", file, "--dataRoot", data, "--browserLaunchEnabled", "false"}
	for _, flag := range []string{"--help", "--version"} {
		if err := runWithStreams(append(append([]string{}, args...), flag), &out, &stderr); err != nil {
			t.Fatal(err)
		}
		if out.Len() == 0 || stderr.Len() != 0 {
			t.Fatalf("%s printed unexpected streams", flag)
		}
		if _, err := os.Stat(file); !os.IsNotExist(err) {
			t.Fatalf("%s created config unexpectedly", flag)
		}
		out.Reset()
		stderr.Reset()
	}
	for i, expected := range f.Runs {
		if err := runWithStreams(args, &out, &stderr); err == nil {
			t.Fatal("expected unusable data directory to prevent boot")
		}
		if out.Len() != 0 {
			t.Fatalf("boot %d wrote stdout %q", i, out.String())
		}
		want := ""
		if len(expected.Warnings) > 0 {
			want = strings.Replace(expected.Warnings[0], "<root>/茶馆 设置.yaml", file, 1) + "\n"
		}
		if got := stderr.String(); got != want {
			t.Fatalf("boot %d stderr %q want %q", i, got, want)
		}
		disk, err := os.ReadFile(file)
		if err != nil || fmt.Sprintf("%x", sha256.Sum256(disk)) != expected.SHA256 {
			t.Fatalf("boot %d config mismatch: %v", i, err)
		}
		out.Reset()
		stderr.Reset()
	}
}

// The successful boot path emits only the first time, independent of trace mode.
func TestFreshConfigNoticeOnSuccessfulRestart(t *testing.T) {
	t.Setenv("GOTAVERN_STARTUP_TRACE", "0")
	install := t.TempDir()
	file := filepath.Join(install, "茶馆 设置.yaml")
	for i := 0; i < 2; i++ {
		var stream bytes.Buffer
		s, err := app.Start(app.StartOptions{
			Args:             []string{"--configPath", file, "--dataRoot", filepath.Join(install, "data"), "--port", "0", "--listen", "false", "--enableIPv4", "true", "--enableIPv6", "false", "--browserLaunchEnabled", "false", "--heartbeatInterval", "0"},
			WorkingDirectory: install, InstallRoot: install, StartupTrace: &stream,
		})
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = s.Close(ctx)
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		want := ""
		if i == 0 {
			want = "Warning: config.yaml not found at " + file + ". Creating a new one with default values.\n"
		}
		if stream.String() != want {
			t.Fatalf("boot %d: %q want %q", i, stream.String(), want)
		}
	}
}
