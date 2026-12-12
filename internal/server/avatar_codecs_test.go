package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/image/bmp"
	"golang.org/x/image/tiff"
)

// Stock 1.19.1 reads uncropped uploads with Jimp and writes PNG card chunks.
// slash-commands.js can call a non-PNG blob "avatar.png". A filename returned
// by /create is not proof that the named card was actually saved.
func TestUncroppedCharacterImageUploadsSurviveReopen(t *testing.T) {
	blue := color.RGBA{17, 51, 238, 255}
	src := image.NewRGBA(image.Rect(0, 0, 24, 36))
	for y := range 36 {
		for x := range 24 {
			src.SetRGBA(x, y, blue)
		}
	}
	var gifImage, bmpImage, tiffImage bytes.Buffer
	if err := gif.Encode(&gifImage, image.NewPaletted(src.Bounds(), color.Palette{blue, color.Black}), nil); err != nil {
		t.Fatal(err)
	}
	if err := bmp.Encode(&bmpImage, src); err != nil {
		t.Fatal(err)
	}
	if err := tiff.Encode(&tiffImage, src, nil); err != nil {
		t.Fatal(err)
	}
	// Solid 24x36 #1133EE from the pinned src/jimp.js WebP encoder.
	webp, err := base64.StdEncoding.DecodeString("UklGRkYAAABXRUJQVlA4IDoAAAAwAgCdASoYACQAAAAAJZwB2APwA/QACFiYeAD+/7P5j///msGw4EIi//zWD///a7FwG4H/2rkAAAAA")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		codec   string
		payload []byte
	}{
		{"gif", gifImage.Bytes()}, {"bmp", bmpImage.Bytes()}, {"tiff", tiffImage.Bytes()}, {"webp", webp},
	} {
		for _, route := range []string{"create", "edit-avatar"} {
			t.Run(tc.codec+"/"+route, func(t *testing.T) {
				env := newCharactersOracleEnv(t, "avatar-codec-reopen")
				const name = "Garden"
				const file = name + ".png"
				card := filepath.Join(env.Directories["characters"], file)
				fields := map[string]string{"ch_name": name, "description": "Café · 雨"}
				filename, wantReply, wantDescription := "garden."+tc.codec, file, fields["description"]
				if route == "edit-avatar" {
					if err := os.WriteFile(card, replayCardPNG(t, name, name), 0600); err != nil {
						t.Fatal(err)
					}
					fields = map[string]string{"avatar_url": file}
					filename, wantReply, wantDescription = "avatar.png", "OK", "replay card"
				}
				ct, body := a20MultipartRequest(t, fields, "avatar", filename, tc.payload)
				w := env.serve(t, "POST", "/api/characters/"+route, ct, body)
				if w.Code != 200 || w.Body.String() != wantReply {
					t.Fatalf("upload: %d %s", w.Code, w.Body.String())
				}
				env.Handler, env.Cookie, env.Token = a19PinAuthenticatedHandler(t, env.DataRoot)
				raw, err := os.ReadFile(card)
				if err != nil {
					t.Fatalf("acknowledged card not on disk: %v", err)
				}
				img, format, err := image.Decode(bytes.NewReader(raw))
				if err != nil || format != "png" || img.Bounds() != src.Bounds() {
					t.Fatalf("replacement is not a 24x36 PNG: %s %v", format, err)
				}
				r, g, b, a := img.At(12, 18).RGBA()
				if r>>8 > 110 || g>>8 > 110 || b>>8 < 150 || a>>8 != 255 {
					t.Fatal("stored card is not opaque blue")
				}
				got := env.serve(t, "POST", "/api/characters/get", "application/json", `{"avatar_url":"Garden.png"}`)
				var response struct {
					Data struct{ Name, Description string }
				}
				if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &response) != nil || response.Data.Name != name || response.Data.Description != wantDescription {
					t.Fatalf("lost character data after reopen: %d %s", got.Code, got.Body.String())
				}
			})
		}
	}
}
