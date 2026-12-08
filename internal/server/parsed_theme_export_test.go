package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestParsedThemeExportAgainstStock(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var tape struct {
				Baseline    struct{ Version, Commit string }
				Input, Wire string
			}
			raw, e := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "parsed-theme-export.json"))
			if e != nil {
				t.Fatal(e)
			}
			if e = json.Unmarshal(raw, &tape); e != nil || tape.Baseline.Version != version || tape.Baseline.Commit != commit || tape.Wire == "" {
				t.Fatal("invalid tape", e)
			}
			d := t.TempDir()
			f := filepath.Join(d, "Evening.json")
			if e = os.WriteFile(f, []byte(tape.Input), 0600); e != nil {
				t.Fatal(e)
			}
			v, e := readAndParseSettingsDirectory(d)
			if e != nil || len(v) != 1 {
				t.Fatal(e, v)
			}
			if string(v[0]) != tape.Wire {
				t.Errorf("got %s; stock %s", v[0], tape.Wire)
			}
			after, e := os.ReadFile(f)
			if e != nil || !bytes.Equal(after, []byte(tape.Input)) {
				t.Fatal("original was changed", e)
			}
		})
	}
}
