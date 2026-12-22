package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image/color"
	"image/png"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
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

// Replay the ordered multipart calls against a single tree. Duplicate staged
// files are distinct observations even when the image bytes are identical.
func TestStockPersonaUploadStaging(t *testing.T) {
	type stagedFile struct {
		Length int
		SHA256 string
	}
	type response struct {
		Status     int
		Type, Body string
	}
	var stock struct {
		Input []byte
		Calls []response
	}
	var media struct {
		Baseline     struct{ Version, Commit string }
		InputSHA256  string
		AfterSuccess []stagedFile
		AfterInvalid []stagedFile
		Refused      []struct {
			Name     string
			Response response
			Uploads  []stagedFile
		}
		AvatarsChanged bool
		AfterRestart   []stagedFile
	}
	for name, dest := range map[string]any{"stock.json": &stock, "stock-media.json": &media} {
		data, err := os.ReadFile(filepath.Join("..", "..", "tests", "compat", "avif", name))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(data, dest); err != nil {
			t.Fatal(err)
		}
	}
	if media.Baseline.Version != upstream.SillyTavernVersion || media.Baseline.Commit != upstream.SillyTavernCommit ||
		len(stock.Input) <= 16 || media.InputSHA256 != fmt.Sprintf("%x", sha256.Sum256(stock.Input)) ||
		len(stock.Calls) != 4 || media.AvatarsChanged || len(media.AfterInvalid) != 1 ||
		media.AfterSuccess == nil || len(media.AfterSuccess) != 0 || media.AfterRestart == nil || len(media.AfterRestart) != 0 ||
		len(media.Refused) != 2 || media.Refused[0].Name != "folder/avatar.png" || media.Refused[1].Name != "CON.png" {
		t.Fatal("incomplete or foreign persona staging observations")
	}
	env := newCharactersOracleEnv(t, "stock-persona-staging")
	checkStaged := func(t *testing.T, want []stagedFile) {
		t.Helper()
		got := deferredUploads(t, env.DataRoot)
		if len(got) != len(want) {
			t.Fatalf("staged upload count = %d, stock = %d", len(got), len(want))
		}
		for i, file := range got {
			if file.Bytes != want[i].Length || file.SHA256 != want[i].SHA256 {
				t.Fatalf("staged upload %d = %+v, stock = %+v", i, file, want[i])
			}
		}
	}
	upload := func(t *testing.T, name string, input []byte, want response) {
		t.Helper()
		ct, body := a20MultipartRequest(t, map[string]string{"overwrite_name": name}, "avatar", "client.png", input)
		res := env.serve(t, "POST", "/api/avatars/upload", ct, body)
		got := response{res.Code, res.Header().Get("Content-Type"), res.Body.String()}
		if got != want {
			t.Fatalf("persona upload %q = %+v, stock = %+v", name, got, want)
		}
	}
	upload(t, "Profile.png", stock.Input, stock.Calls[2])
	checkStaged(t, media.AfterSuccess)
	profile := filepath.Join(env.Directories["avatars"], "Profile.png")
	before, err := os.ReadFile(profile)
	if err != nil {
		t.Fatal(err)
	}
	t.Run("Truncated", func(t *testing.T) {
		upload(t, "Rejected.png", stock.Input[:16], stock.Calls[3])
		checkStaged(t, media.AfterInvalid)
	})
	for i, step := range media.Refused {
		t.Run(step.Name, func(t *testing.T) {
			if len(step.Uploads) != i+2 || step.Response.Status != 400 {
				t.Fatal("missing ordered refusal observation")
			}
			upload(t, step.Name, stock.Input, step.Response)
			checkStaged(t, step.Uploads)
		})
	}
	files, err := os.ReadDir(env.Directories["avatars"])
	if err != nil || len(files) != 1 || files[0].Name() != "Profile.png" {
		t.Fatalf("a rejected upload changed the installed avatars: %v (%v)", files, err)
	}
	if after, err := os.ReadFile(profile); err != nil || !bytes.Equal(before, after) {
		t.Fatalf("a rejected upload changed the saved portrait: %v", err)
	}
	entries, err := os.ReadDir(filepath.Join(env.DataRoot, "_uploads"))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() || (runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0) {
			t.Fatalf("expected a private staging file, got %v (%v)", info, err)
		}
	}
	cleanup := startup.CleanUploads(env.DataRoot)
	if cleanup.Count != len(entries) || len(cleanup.Errors) != 0 {
		t.Fatalf("startup cleanup = %+v", cleanup)
	}
	checkStaged(t, media.AfterRestart)
}
