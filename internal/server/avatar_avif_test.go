package server

import (
	"bytes"
	"encoding/json"
	"image/color"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

// The reference uses the stock Jimp AVIF encoder and the actual SillyTavern
// handlers. A successful create response alone also occurs with no PNG on disk.
func TestStockAVIFUploads(t *testing.T) {
	var stock struct {
		Baseline struct{ Version, Commit string }
		Input    []byte
		Crop     json.RawMessage
		Calls    []struct {
			Status     int
			Type, Body string
		}
		Pictures map[string]struct {
			Width, Height int
			RGBA          []byte
		}
		Edited bool
	}
	data, err := os.ReadFile(filepath.Join("..", "..", "tests", "compat", "avif", "stock.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &stock); err != nil {
		t.Fatal(err)
	}
	if stock.Baseline.Version != upstream.SillyTavernVersion || stock.Baseline.Commit != upstream.SillyTavernCommit ||
		len(stock.Calls) != 4 || len(stock.Pictures) != 3 || !stock.Edited || len(stock.Input) <= 16 || string(stock.Input[4:12]) != "ftypavif" {
		t.Fatal("incomplete or foreign AVIF handoff observation")
	}
	if bytes.Equal(stock.Pictures["New"].RGBA, stock.Pictures["Existing"].RGBA) {
		t.Fatal("fixture cannot distinguish the cropped and uncropped images")
	}
	env := newCharactersOracleEnv(t, "avif-stock")
	existing := filepath.Join(env.Directories["characters"], "Existing.png")
	if err := os.WriteFile(existing, replayCardPNG(t, "Existing", "Existing"), 0o600); err != nil {
		t.Fatal(err)
	}
	for i, step := range []struct {
		name, route, dir, filename string
		fields                     map[string]string
		body                       []byte
	}{
		{"New", "characters/create", "characters", "client.png", map[string]string{"ch_name": "New", "description": "AVIF · 茶 New", "first_mes": "Hello New"}, stock.Input},
		{"Existing", "characters/edit-avatar?crop=" + url.QueryEscape(string(stock.Crop)), "characters", "avatar.avif", map[string]string{"avatar_url": "Existing.png"}, stock.Input},
		{"Profile", "avatars/upload", "avatars", "client.png", map[string]string{"overwrite_name": "Profile.png"}, stock.Input},
		{"Rejected", "avatars/upload", "avatars", "client.png", map[string]string{"overwrite_name": "Rejected.png"}, stock.Input[:16]},
	} {
		t.Run(step.name, func(t *testing.T) {
			want := stock.Calls[i]
			ct, body := a20MultipartRequest(t, step.fields, "avatar", step.filename, step.body)
			res := env.serve(t, "POST", "/api/"+step.route, ct, body)
			if res.Code != want.Status || res.Header().Get("Content-Type") != want.Type || res.Body.String() != want.Body {
				t.Fatalf("response = %d %q %q, stock = %+v", res.Code, res.Header().Get("Content-Type"), res.Body.String(), want)
			}
			file := filepath.Join(env.Directories[step.dir], step.name+".png")
			raw, err := os.ReadFile(file)
			if step.name == "Rejected" {
				if !os.IsNotExist(err) || want.Status != 400 {
					t.Fatalf("truncated upload must be refused without a write: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("acknowledged AVIF was not persisted: %v", err)
			}
			pic := stock.Pictures[step.name]
			img, err := png.Decode(bytes.NewReader(raw))
			if err != nil || pic.Width <= 0 || pic.Height <= 0 || len(pic.RGBA) != 4*pic.Width*pic.Height ||
				img.Bounds().Dx() != pic.Width || img.Bounds().Dy() != pic.Height {
				t.Fatalf("expected a decodable %dx%d PNG: %v", pic.Width, pic.Height, err)
			}
			pixels := make([]byte, 0, len(pic.RGBA))
			for y := range pic.Height {
				for x := range pic.Width {
					c := color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
					pixels = append(pixels, c.R, c.G, c.B, c.A)
				}
			}
			for i, want := range pic.RGBA {
				if pixels[i] != want {
					t.Fatalf("RGBA byte %d = %d, stock = %d", i, pixels[i], want)
				}
			}
		})
	}
}
