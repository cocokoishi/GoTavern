package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestOrdinaryAvatarReplacementPersistsAfterReopen(t *testing.T) {
	type preview struct {
		Format, Tone  string
		Width, Height int
	}
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline                           struct{ Version, Commit string }
				Name, Original, Replacement, Reply string
				Before, After, Again               preview
				Status                             int
				CacheRemoved                       bool
				Geometry                           [2]int
				CardData                           any
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "avatar-image-reopen.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || f.Name != "Garden Guide.png" || f.Before.Tone != "red" || f.After.Tone != "blue" || f.Status != 200 || !f.CacheRemoved {
				t.Fatal("unexpected stock fixture")
			}
			env := newCharactersOracleEnv(t, "avatar-image-reopen")
			decode := func(s string) []byte {
				t.Helper()
				b, err := base64.StdEncoding.DecodeString(s)
				if err != nil {
					t.Fatal(err)
				}
				return b
			}
			card := filepath.Join(env.Directories["characters"], f.Name)
			cache := filepath.Join(env.Directories["thumbnailsAvatar"], f.Name)
			if err = os.WriteFile(card, decode(f.Original), 0600); err != nil {
				t.Fatal(err)
			}
			checkPreview := func(want preview) {
				t.Helper()
				w := env.serve(t, "GET", "/thumbnail?type=avatar&file="+url.QueryEscape(f.Name), "", "")
				if w.Code != 200 {
					t.Fatalf("preview %d: %s", w.Code, w.Body.String())
				}
				img, format, err := image.Decode(bytes.NewReader(w.Body.Bytes()))
				if err != nil {
					t.Fatal(err)
				}
				bounds := img.Bounds()
				r, g, b, _ := img.At(bounds.Min.X+bounds.Dx()/2, bounds.Min.Y+bounds.Dy()/2).RGBA()
				tone := "other"
				if r>>8 > 150 && b>>8 < 110 && g>>8 < 110 {
					tone = "red"
				} else if b>>8 > 150 && r>>8 < 110 && g>>8 < 110 {
					tone = "blue"
				}
				if got := (preview{format, tone, bounds.Dx(), bounds.Dy()}); got != want {
					t.Fatalf("preview got %+v want %+v", got, want)
				}
				disk, err := os.ReadFile(cache)
				if err != nil || !bytes.Equal(disk, w.Body.Bytes()) {
					t.Fatalf("served and cached preview differ: %v", err)
				}
			}
			// Plain PNGs and animated PNGs keep their original chunks on the no-crop path.
			apng := decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEACgAAWn8w0AAAAA1JREFUeJxj+M/A8B8ABQAB/4mZPR0AAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAAAAAEACgAAwQzaBAAAABFmZEFUAAAAAnicY2Bg+P8fAAMCAf/1e6XXAAAAAElFTkSuQmCC")
			stage := filepath.Join(t.TempDir(), "input")
			for _, raw := range [][]byte{decode(f.Original), apng} {
				if err := os.WriteFile(stage, raw, 0600); err != nil {
					t.Fatal(err)
				}
				if !bytes.Equal(cardImageBytes(stage, nil), raw) {
					t.Fatal("no-crop PNG pass-through changed original bytes")
				}
			}
			if err := os.WriteFile(stage, decode(f.Replacement), 0600); err != nil {
				t.Fatal(err)
			}
			crop := &avatarCrop{x: 2, y: 3, width: 7, height: 9}
			cropped, format, err := image.Decode(bytes.NewReader(cardImageBytes(stage, crop)))
			if err != nil || format != "png" || cropped.Bounds().Dx() != 7 || cropped.Bounds().Dy() != 9 {
				t.Fatalf("explicit JPEG crop failed: format %s, err %v", format, err)
			}
			checkPreview(f.Before)
			ct, body := a20MultipartRequest(t, map[string]string{"avatar_url": f.Name}, "avatar", "replacement.jpg", decode(f.Replacement))
			w := env.serve(t, "POST", "/api/characters/edit-avatar", ct, body)
			if w.Code != f.Status || w.Body.String() != f.Reply {
				t.Fatalf("avatar edit: %d %q; stock: %d %q", w.Code, w.Body.String(), f.Status, f.Reply)
			}
			if _, err = os.Stat(cache); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("old cached thumbnail not evicted: %v", err)
			}
			env.Handler, env.Cookie, env.Token = a19PinAuthenticatedHandler(t, env.DataRoot)
			checkPreview(f.After)
			checkPreview(f.Again)
			img, err := os.ReadFile(card)
			if err != nil {
				t.Fatal(err)
			}
			persisted, format, err := image.Decode(bytes.NewReader(img))
			if err != nil || format != "png" {
				t.Fatalf("persisted card: %s %v", format, err)
			}
			if geom := [2]int{persisted.Bounds().Dx(), persisted.Bounds().Dy()}; geom != f.Geometry {
				t.Fatalf("persisted card geometry %v; stock %v", geom, f.Geometry)
			}
			metadata, err := readPngCardText(img)
			if err != nil {
				t.Fatal(err)
			}
			var got struct{ Data any }
			if err = json.Unmarshal([]byte(metadata), &got); err != nil || !reflect.DeepEqual(got.Data, f.CardData) {
				t.Fatalf("persisted card data %v want %v (%v)", got.Data, f.CardData, err)
			}
		})
	}
}
