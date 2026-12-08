package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"image/gif"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestStockGalleryAnimatedGIFAcrossReopen(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline                        struct{ Version, Commit string }
				Name, Original, Updated, Poster string
				Steps                           []struct {
					Generation, Status                int
					Flag, ContentType, Length, SHA256 string
				}
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "gallery-gif-reopen.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(raw, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || f.Name != "Garden lights.GIF" || len(f.Steps) != 6 {
				t.Fatal("unexpected capture")
			}
			decode := func(s string) []byte {
				t.Helper()
				b, err := base64.StdEncoding.DecodeString(s)
				if err != nil {
					t.Fatal(err)
				}
				return b
			}
			env := newCharactersOracleEnv(t, "gallery-gif-reopen")
			src := filepath.Join(env.Directories["backgrounds"], f.Name)
			cached := filepath.Join(env.Directories["thumbnailsBg"], f.Name)
			poster := decode(f.Poster)
			if err = os.WriteFile(cached, poster, 0600); err != nil {
				t.Fatal(err)
			}
			for generation, b64 := range []string{f.Original, f.Updated} {
				asset := decode(b64)
				if err = os.WriteFile(src, asset, 0600); err != nil {
					t.Fatal(err)
				}
				if generation == 1 {
					env.Handler, env.Cookie, env.Token = a19PinAuthenticatedHandler(t, env.DataRoot)
				}
				for index, flag := range []string{"", "false", "true"} {
					step := f.Steps[3*generation+index]
					if step.Generation != generation || step.Flag != flag || step.Status != 200 || step.ContentType != "image/gif" {
						t.Fatal("unexpected valid GIF observation")
					}
					route := "/thumbnail?type=bg&file=" + url.QueryEscape(f.Name)
					if flag != "" {
						route += "&animated=" + flag
					}
					w := env.serve(t, "GET", route, "", "")
					data := w.Body.Bytes()
					sum := sha256.Sum256(data)
					if w.Code != step.Status || w.Header().Get("Content-Type") != step.ContentType || w.Header().Get("Content-Length") != step.Length || hex.EncodeToString(sum[:]) != step.SHA256 || !bytes.Equal(data, asset) {
						t.Fatalf("generation %d flag %q: response %d, type %q, length %q, sha %x", generation, flag, w.Code, w.Header().Get("Content-Type"), w.Header().Get("Content-Length"), sum)
					}
					anim, err := gif.DecodeAll(bytes.NewReader(data))
					if err != nil {
						t.Fatal(err)
					}
					delay := [][]int{{10, 20}, {7, 12, 25}}[generation]
					if anim.Config.Width != 8 || anim.Config.Height != 5 || anim.LoopCount != 2 || len(anim.Image) != len(delay) || !reflect.DeepEqual(anim.Delay, delay) {
						t.Fatalf("lost frames/timing: %d frames %v", len(anim.Image), anim.Delay)
					}
					saved, err := os.ReadFile(cached)
					if err != nil || !bytes.Equal(saved, poster) {
						t.Fatalf("stock poster changed: %v", err)
					}
				}
			}
		})
	}
}
