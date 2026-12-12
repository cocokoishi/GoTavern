package configinit

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
	"gopkg.in/yaml.v3"
)

// Stock 1.19.0 and 1.19.1 count an array as one config key. Defaults may fill
// a short array in memory; they must not alone cause an on-disk rewrite.
func TestConfigArrayDefaultsWriteback(t *testing.T) {
	defaults, err := upstream.Assets.ReadFile("default/config.yaml")
	if err != nil {
		t.Fatal(err)
	}
	const original = "'bg': [160, 90]"
	if bytes.Count(defaults, []byte(original)) != 1 {
		t.Fatal("stock thumbnail defaults changed")
	}
	short := bytes.Replace(defaults, []byte(original), []byte("'bg': [240]"), 1)
	for _, tc := range []struct {
		name        string
		input       []byte
		wantRewrite bool
		wantWidth   int
	}{
		{"short array alone", short, false, 240},
		{"short bg and unrelated shortened avatar list", bytes.Replace(short, []byte("'avatar': [96, 144]"), []byte("'avatar': [128]"), 1), false, 240},
		{"empty persona alone", bytes.Replace(short, []byte("'persona': [96, 144]"), []byte("'persona': []"), 1), false, 240},
		{"short whitelist alone", bytes.Replace(short, []byte("whitelist:\n  - ::1\n  - 127.0.0.1"), []byte("whitelist:\n  - 127.0.0.1"), 1), false, 240},
		{"short avatar and migration", append(bytes.Replace(short, []byte("'avatar': [96, 144]"), []byte("'avatar': [128]"), 1), []byte("\nautorun: false\n")...), true, 240},
		{"short array and missing scalar", bytes.Replace(short, []byte("skipContentCheck: false\n"), nil, 1), true, 240},
		{"present empty dimensions mapping", bytes.Replace(defaults, []byte("{ 'bg': [160, 90], 'avatar': [96, 144], 'persona': [96, 144] }"), []byte("{}"), 1), true, 160},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := append([]byte("# Keep my note\n"), tc.input...)
			cfg := filepath.Join(t.TempDir(), "config.yaml")
			if err := os.WriteFile(cfg, input, 0600); err != nil {
				t.Fatal(err)
			}
			result, err := Initialize(cfg)
			if err != nil {
				t.Fatal(err)
			}
			first, err := os.ReadFile(cfg)
			if err != nil {
				t.Fatal(err)
			}
			if result.Created || result.Updated != tc.wantRewrite || bytes.Equal(input, first) == tc.wantRewrite {
				t.Fatalf("first init: %+v, input preserved=%t, want rewrite=%t", result, bytes.Equal(input, first), tc.wantRewrite)
			}
			var parsed struct {
				Thumbnails       struct{ Dimensions map[string][]int }
				SkipContentCheck *bool `yaml:"skipContentCheck"`
			}
			if err := yaml.Unmarshal(first, &parsed); err != nil {
				t.Fatal(err)
			}
			bg := parsed.Thumbnails.Dimensions["bg"]
			if len(bg) == 0 || bg[0] != tc.wantWidth || (tc.wantRewrite && (len(bg) != 2 || bg[1] != 90)) || (!tc.wantRewrite && len(bg) != 1) || parsed.SkipContentCheck == nil || *parsed.SkipContentCheck {
				t.Fatalf("wrong persisted defaults: bg=%v, skipContentCheck=%v", bg, parsed.SkipContentCheck)
			}
			if tc.name == "short avatar and migration" && !slices.Equal(parsed.Thumbnails.Dimensions["avatar"], []int{128, 144}) {
				t.Fatalf("migration did not also complete avatar dimensions: %v", parsed.Thumbnails.Dimensions)
			}
			second, err := Initialize(cfg)
			if err != nil {
				t.Fatal(err)
			}
			again, err := os.ReadFile(cfg)
			if err != nil || second.Created || second.Updated || !bytes.Equal(first, again) {
				t.Fatalf("second init changed bytes: %+v, %v", second, err)
			}
		})
	}
}
