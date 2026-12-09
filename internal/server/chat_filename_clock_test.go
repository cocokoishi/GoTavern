package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
	_ "time/tzdata"
)

// Replays concrete local-time filename values rather than normalizing every timestamp to a marker.
func TestChatFilenameClockAgainstStock(t *testing.T) {
	pins := map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"}
	for version, commit := range pins {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "chat-filename-clock.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline     struct{ Version, Commit string }
				Observations []struct{ Zone, Instant, Suffix string }
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != commit || len(f.Observations) != 24 {
				t.Fatalf("unexpected clock fixture baseline or length: %s %s %d", f.Baseline.Version, f.Baseline.Commit, len(f.Observations))
			}
			unique := map[string]bool{}
			zones := map[string]int{"UTC": 0, "Asia/Shanghai": 0, "America/New_York": 0}
			for _, r := range f.Observations {
				if _, ok := zones[r.Zone]; !ok {
					t.Fatal("unexpected time zone " + r.Zone)
				}
				zones[r.Zone]++
				key := r.Zone + "/" + r.Instant
				if unique[key] {
					t.Fatal("duplicate " + key)
				}
				unique[key] = true
				zone, err := time.LoadLocation(r.Zone)
				if err != nil {
					t.Fatal(err)
				}
				ts, err := time.Parse(time.RFC3339Nano, r.Instant)
				if err != nil {
					t.Fatal(err)
				}
				if got := humanizedDateTime(ts.In(zone)); got != r.Suffix {
					t.Errorf("%s: got %q; stock %q", key, got, r.Suffix)
				}
			}
			for zone, count := range zones {
				if count != 8 {
					t.Errorf("time zone %s: got %d cases; want 8", zone, count)
				}
			}
		})
	}
}
