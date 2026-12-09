package server

// THE /thumbnail REPRODUCER (AGENTS.md 31, 44, 45, 46). It is RED today because this server registers
// no /thumbnail route at all, and it is written to fail for that reason and no other.
//
// WHY THIS ROUTE IS A P0 AND NOT A GAP: pinned public/script.js builds /thumbnail?type=<bg|avatar|
// persona>&file=<name> in getThumbnailUrl, which buildAvatarList calls for the character list and which
// group-chats.js, bookmarks.js, personas.js and backgrounds.js call for every avatar and background tile
// they render (AGENTS.md 44). The browser has no fallback, so with this route absent every one of those
// images is a broken image on a real user's page.
//
// PROVENANCE (rule 4): the observable list below is SOURCE-DERIVED from pinned
// src/endpoints/thumbnails.js (mounted app.use('/thumbnail', thumbnailRouter) in src/server-startup.js,
// GET-only, plus publicRouter.get('/') so both /thumbnail and /thumbnail/ answer), and each assertion
// names the pinned behaviour it reproduces. It is NOT a capture: the route needs a session and a data
// root that no route-level fixture carries, and the bytes are a codec decision recorded in
// ARCHITECTURE.md 35.2. So this asserts the OBSERVABLE -- status, MIME, decodability and dimensions --
// and never byte equality with Jimp.
//
// Type -> directory mapping is pinned (thumbnails.js getThumbnailFolder/getOriginalFolder):
//
//	avatar   originals <user>/characters     cache <user>/thumbnails/avatar
//	persona  originals <user>/User Avatars   cache <user>/thumbnails/persona
//	bg       originals <user>/backgrounds    cache <user>/thumbnails/bg
//
// Of the cases the contract has, `thumbnails.enabled=false` and the cache-regeneration pair (mtime vs
// ctime) need the config plumbing and the cache writer, so they land in the implementation commit
// rather than here; the four status branches and the two dimension branches are reachable today and
// they are what makes this red.

import (
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// writeThumbnailSourcePNG plants an original of a known, non-square size so a cover/resize that
// silently does nothing is distinguishable from one that ran. The configured defaults are
// thumbnails.dimensions.avatar = [96,144] and .bg = [160,90] (internal/commandline/options.go:262-265).
const (
	thumbnailSourceWidth  = 400
	thumbnailSourceHeight = 300
)

func writeThumbnailSourcePNG(t *testing.T, path string) []byte {
	t.Helper()
	picture := image.NewRGBA(image.Rect(0, 0, thumbnailSourceWidth, thumbnailSourceHeight))
	for y := 0; y < thumbnailSourceHeight; y++ {
		for x := 0; x < thumbnailSourceWidth; x++ {
			picture.Set(x, y, color.RGBA{R: uint8(x % 256), G: uint8(y % 256), B: 128, A: 255})
		}
	}
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, picture); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buffer.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func decodeThumbnail(t *testing.T, body []byte) image.Image {
	t.Helper()
	decoded, format, err := image.Decode(bytes.NewReader(body))
	if err != nil {
		t.Fatalf("/thumbnail body does not decode as an image (%v); the frontend puts this in an <img>", err)
	}
	if format == "" {
		t.Fatal("/thumbnail body decoded with an empty format")
	}
	return decoded
}

// TestPinnedThumbnailServesTheObservableContract is the gate. Every case names the pinned behaviour.
func TestPinnedThumbnailServesTheObservableContract(t *testing.T) {
	harness := newFrontendAssetHarness(t)
	userRoot := filepath.Join(harness.dataRoot, "default-user")

	avatarOriginal := filepath.Join(userRoot, "characters", "hero.png")
	writeThumbnailSourcePNG(t, avatarOriginal)
	backgroundOriginal := filepath.Join(userRoot, "backgrounds", "scene.png")
	writeThumbnailSourcePNG(t, backgroundOriginal)
	personaOriginal := filepath.Join(userRoot, "User Avatars", "me.png")
	writeThumbnailSourcePNG(t, personaOriginal)

	t.Run("avatar thumbnail decodes at the configured dimensions", func(t *testing.T) {
		response := harness.get(t, "/thumbnail?type=avatar&file=hero.png", true)
		if response.Code != http.StatusOK {
			t.Fatalf("GET /thumbnail?type=avatar&file=hero.png = %d, pinned answers 200 with a resized image; the character list and every chat avatar render this URL (body: %.120q)",
				response.Code, response.Body.String())
		}
		// The MIME comes from the ORIGINAL filename's extension, not from the encoded format
		// (pinned res.sendFile keeps the original name), so a .png original is served image/png.
		if got := response.Header().Get("Content-Type"); !strings.HasPrefix(got, "image/png") {
			t.Fatalf("Content-Type = %q, pinned serves the cached file under the original name, so a .png original is image/png", got)
		}
		decoded := decodeThumbnail(t, response.Body.Bytes())
		bounds := decoded.Bounds()
		// avatar uses COVER to exactly the configured size: 96x144.
		if bounds.Dx() != 96 || bounds.Dy() != 144 {
			t.Fatalf("avatar thumbnail is %dx%d, pinned covers to the configured [96,144] (thumbnails.dimensions.avatar)", bounds.Dx(), bounds.Dy())
		}
	})

	t.Run("the trailing-slash spelling answers too", func(t *testing.T) {
		// pinned mounts the router at '/thumbnail' and registers publicRouter.get('/'), so
		// /thumbnail/ is the same handler; the frontend builds the other spelling but a direct
		// navigation reaches this one.
		response := harness.get(t, "/thumbnail/?type=avatar&file=hero.png", true)
		if response.Code != http.StatusOK {
			t.Fatalf("GET /thumbnail/?type=avatar&file=hero.png = %d, pinned answers 200 (publicRouter.get('/') under app.use('/thumbnail'))", response.Code)
		}
	})

	t.Run("bg thumbnail is fitted, not covered", func(t *testing.T) {
		response := harness.get(t, "/thumbnail?type=bg&file=scene.png", true)
		if response.Code != http.StatusOK {
			t.Fatalf("GET /thumbnail?type=bg&file=scene.png = %d, pinned answers 200; backgrounds.js renders every gallery tile from this URL", response.Code)
		}
		decoded := decodeThumbnail(t, response.Body.Bytes())
		bounds := decoded.Bounds()
		// bg keeps the aspect ratio inside the configured area: 160x90 over a 4:3 source gives
		// round(sqrt(14400*4/3)) x round(sqrt(14400*3/4)) = 139 x 104.
		if bounds.Dx() != 139 || bounds.Dy() != 104 {
			t.Fatalf("bg thumbnail is %dx%d, pinned fits the configured 160x90 area to the source ratio (want 139x104 for a 4:3 original)", bounds.Dx(), bounds.Dy())
		}
	})

	t.Run("persona thumbnail uses its own directory and size", func(t *testing.T) {
		response := harness.get(t, "/thumbnail?type=persona&file=me.png", true)
		if response.Code != http.StatusOK {
			t.Fatalf("GET /thumbnail?type=persona&file=me.png = %d, pinned reads originals from <user>/User Avatars and answers 200; personas.js renders this", response.Code)
		}
		decoded := decodeThumbnail(t, response.Body.Bytes())
		bounds := decoded.Bounds()
		if bounds.Dx() != 96 || bounds.Dy() != 144 {
			t.Fatalf("persona thumbnail is %dx%d, pinned covers to the configured [96,144]", bounds.Dx(), bounds.Dy())
		}
	})

	t.Run("a repeated query key is a 400 because the value is not a string", func(t *testing.T) {
		// Express turns a repeated key into an array, pinned's typeof check rejects it, and the
		// REASON matters as much as the status: it is not a validation of the file name.
		response := harness.get(t, "/thumbnail?type=avatar&type=avatar&file=hero.png", true)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("repeated `type` = %d, pinned answers 400 because typeof value !== 'string''", response.Code)
		}
	})

	t.Run("an unknown type is a 400", func(t *testing.T) {
		response := harness.get(t, "/thumbnail?type=bogus&file=hero.png", true)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("type=bogus = %d, pinned answers 400 for a value outside {bg,avatar,persona}", response.Code)
		}
	})

	t.Run("a missing file parameter is a 400", func(t *testing.T) {
		response := harness.get(t, "/thumbnail?type=avatar", true)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("missing `file` = %d, pinned answers 400 (the same typeof !== 'string' guard)", response.Code)
		}
	})

	t.Run("a name sanitize-filename would change is a 403", func(t *testing.T) {
		// pinned: const sanitized = sanitize(rawFile); if (sanitized !== rawFile) return 403.
		// Real filenames include CJK, spaces and interior dots, and the comparison is an IDENTITY,
		// not a security hardening -- so `../hero.png` is refused as a mismatch, not as a traversal.
		response := harness.get(t, "/thumbnail?type=avatar&file=../hero.png", true)
		if response.Code != http.StatusForbidden {
			t.Fatalf("file=../hero.png = %d, pinned compares sanitize(raw) with raw and answers 403 on any mismatch", response.Code)
		}
	})

	t.Run("a missing original is a 404", func(t *testing.T) {
		response := harness.get(t, "/thumbnail?type=avatar&file=absent.png", true)
		if response.Code != http.StatusNotFound {
			t.Fatalf("file=absent.png = %d, pinned answers 404 when the original does not exist", response.Code)
		}
	})

	t.Run("an animated extension serves the original bytes verbatim", func(t *testing.T) {
		// A .gif is short-circuited before the cache check, so it is never resized; the same holds
		// for any extension in SKIPPED_EXTENSIONS with animated=true.
		gifBytes := []byte("GIF89a-not-really-a-gif-but-byte-identical-to-what-was-planted")
		if err := os.WriteFile(filepath.Join(userRoot, "characters", "dance.gif"), gifBytes, 0o600); err != nil {
			t.Fatal(err)
		}
		response := harness.get(t, "/thumbnail?type=avatar&file=dance.gif", true)
		if response.Code != http.StatusOK {
			t.Fatalf("GET /thumbnail?type=avatar&file=dance.gif = %d, pinned serves the original (200)", response.Code)
		}
		if !bytes.Equal(response.Body.Bytes(), gifBytes) {
			t.Fatalf("a .gif must be served BYTE-IDENTICAL (it is short-circuited before any re-encode), got %d bytes", response.Body.Len())
		}
	})
}

// The pinned Jimp JPEG path drops alpha without darkening visible RGB. A real
// Node 1.19.0 gallery request for a partially transparent PNG returned
// (230,131,66), whereas compositing the same sample over opaque black returned
// (101,57,30). Use large uniform regions so JPEG chroma ringing at boundaries
// cannot accidentally satisfy this test.
func TestPinnedThumbnailJPEGKeepsPartiallyTransparentColor(t *testing.T) {
	harness := newFrontendAssetHarness(t)
	root := filepath.Join(harness.dataRoot, "default-user")
	im := image.NewNRGBA(image.Rect(0, 0, 640, 360))
	for y := 0; y < im.Bounds().Dy(); y++ {
		for x := 0; x < im.Bounds().Dx(); x++ {
			switch {
			case x >= 80 && x < 320 && y >= 40 && y < 320:
				im.SetNRGBA(x, y, color.NRGBA{R: 230, G: 130, B: 66, A: 112})
			case x >= 340 && x < 600 && y >= 40 && y < 320:
				im.SetNRGBA(x, y, color.NRGBA{R: 46, G: 128, B: 216, A: 207})
			default:
				im.SetNRGBA(x, y, color.NRGBA{R: 17, G: 202, B: 69})
			}
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, im); err != nil {
		t.Fatal(err)
	}
	type pixel struct {
		x, y    int
		r, g, b uint8
	}
	for _, tc := range []struct {
		kind, directory string
		width, height   int
		samples         []pixel
	}{
		{"bg", "backgrounds", 160, 90, []pixel{{5, 5, 0, 0, 0}, {38, 38, 230, 131, 66}, {110, 45, 47, 128, 217}}},
		{"avatar", "characters", 96, 144, []pixel{{48, 5, 0, 0, 0}, {24, 72, 230, 131, 66}, {72, 72, 47, 128, 217}}},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			file := "alpha.png"
			if err := os.WriteFile(filepath.Join(root, tc.directory, file), encoded.Bytes(), 0o600); err != nil {
				t.Fatal(err)
			}
			response := harness.get(t, "/thumbnail?type="+tc.kind+"&file="+file, true)
			if response.Code != http.StatusOK {
				t.Fatalf("thumbnail returned HTTP %d", response.Code)
			}
			decoded, err := jpeg.Decode(response.Body)
			if err != nil {
				t.Fatalf("expected a generated JPEG, not a fallback: %v", err)
			}
			if decoded.Bounds().Dx() != tc.width || decoded.Bounds().Dy() != tc.height {
				t.Fatalf("thumbnail dimensions = %v, want %dx%d", decoded.Bounds(), tc.width, tc.height)
			}
			for _, sample := range tc.samples {
				got := color.NRGBAModel.Convert(decoded.At(sample.x, sample.y)).(color.NRGBA)
				for _, pair := range [][2]uint8{{got.R, sample.r}, {got.G, sample.g}, {got.B, sample.b}} {
					delta := int(pair[0]) - int(pair[1])
					if delta < -4 || delta > 4 {
						t.Errorf("pixel (%d,%d) = %v, want RGB near (%d,%d,%d)", sample.x, sample.y, got, sample.r, sample.g, sample.b)
						break
					}
				}
			}
		})
	}
}

// With an explicit width but no height, stock 1.19.1 returns the original
// background on a cache miss; an already existing cache still wins.
func TestPinnedShortBackgroundDimensionsKeepOriginal(t *testing.T) {
	dataRoot := t.TempDir()
	userRoot := filepath.Join(dataRoot, "default-user")
	original := writeThumbnailSourcePNG(t, filepath.Join(userRoot, "backgrounds", "blue-room.png"))
	cached := filepath.Join(userRoot, "thumbnails", "bg", "blue-room.png")
	h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{
		InstallRoot: t.TempDir(), DataRoot: dataRoot,
		ImageMetadataThumbnailDimensions: map[string]any{"bg": []any{240}},
	})
	target := "/thumbnail?type=bg&file=blue-room.png"
	get := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
		return w
	}
	r := get()
	if r.Code != http.StatusOK || !bytes.Equal(r.Body.Bytes(), original) {
		t.Fatalf("short background dimensions served %d with %d bytes, want original %d bytes", r.Code, r.Body.Len(), len(original))
	}
	if _, err := os.Stat(cached); !os.IsNotExist(err) {
		t.Fatalf("unexpected cache after fallback: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(cached), 0700); err != nil {
		t.Fatal(err)
	}
	var ready bytes.Buffer
	if err := png.Encode(&ready, image.NewRGBA(image.Rect(0, 0, 24, 16))); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cached, ready.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	r = get()
	if r.Code != http.StatusOK || !bytes.Equal(r.Body.Bytes(), ready.Bytes()) {
		t.Fatalf("existing thumbnail cache was not honored (%d, %d bytes)", r.Code, r.Body.Len())
	}
}
