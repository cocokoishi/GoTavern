package app

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/upstream"
)

func TestHeartbeatBranchMatchesActiveStockObservation(t *testing.T) {
	var capture struct {
		Baseline     struct{ Version, Commit string }
		Observations struct {
			Zero struct {
				FilePresent bool
				Timers      int
			}
			Enabled struct {
				Created, IntegerTimestamp, Advanced bool
				Keys                                []string
			}
		}
	}
	name := filepath.Join("..", "..", "tests", "oracle", upstream.SillyTavernVersion, "heartbeat-block.json")
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &capture); err != nil {
		t.Fatal(err)
	}
	if capture.Baseline.Version != upstream.SillyTavernVersion || capture.Baseline.Commit != upstream.SillyTavernCommit {
		t.Fatal("heartbeat observation belongs to a different stock release")
	}
	for _, interval := range []string{"0", "0.05"} {
		t.Run(interval, func(t *testing.T) {
			root := t.TempDir()
			config := "skipContentCheck: true\nautoConnect: false\nextensions:\n  enabled: false\n  autoUpdate: false\n"
			if err := os.WriteFile(filepath.Join(root, "config.yaml"), []byte(config), 0600); err != nil {
				t.Fatal(err)
			}
			running, err := Start(StartOptions{
				Args: []string{"--listen", "false", "--enableIPv4", "true", "--enableIPv6", "false",
					"--browserLaunchEnabled", "false", "--heartbeatInterval", interval,
					"--port", strconv.Itoa(availableIPv4Port(t))},
				WorkingDirectory:         root,
				InstallRoot:              root,
				InterfaceAddresses:       []net.Addr{},
				WaitBeforeLegacyDataMove: func(time.Duration) {},
			})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				ctx, cancel := context.WithTimeout(context.Background(), time.Second)
				defer cancel()
				if err := running.Close(ctx); err != nil {
					t.Error(err)
				}
			})
			file := filepath.Join(running.CommandLine.Paths.RuntimeDataRoot, "heartbeat.json")
			if interval == "0" {
				_, err := os.Stat(file)
				if (err == nil) != capture.Observations.Zero.FilePresent ||
					(running.heartbeat == nil) != (capture.Observations.Zero.Timers == 0) ||
					(err != nil && !errors.Is(err, os.ErrNotExist)) {
					t.Fatalf("disabled heartbeat file=%v writer=%v", err, running.heartbeat != nil)
				}
				return
			}
			want := capture.Observations.Enabled
			read := func() int64 {
				raw, err := os.ReadFile(file)
				if err != nil {
					t.Fatal(err)
				}
				var fields map[string]json.RawMessage
				var stamp int64
				if !want.Created || json.Unmarshal(raw, &fields) != nil || len(fields) != len(want.Keys) ||
					len(want.Keys) != 1 || want.Keys[0] != "timestamp" || json.Unmarshal(fields["timestamp"], &stamp) != nil ||
					!want.IntegerTimestamp || stamp <= 0 {
					t.Fatalf("unrecognized stock heartbeat shape: %s", raw)
				}
				return stamp
			}
			first := read()
			deadline := time.Now().Add(3 * time.Second)
			for !time.Now().After(deadline) {
				if read() > first && want.Advanced {
					return
				}
				time.Sleep(5 * time.Millisecond)
			}
			t.Fatal("enabled heartbeat did not advance like stock")
		})
	}
}
