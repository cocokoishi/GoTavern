package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

// The normal BYAF public display filename differs from the character's name.
// Stock places the alternate icon under the character name and retains its original bytes.
func TestOrdinaryBYAFAlternateIcon(t *testing.T) {
	read := func(parts ...string) []byte {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(parts...))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	var capture struct {
		Baseline      struct{ Version, Commit string }
		ArchiveSHA256 string
		Response      characterResponseFixture
		Card          struct{ Path, Name, DataName, PixelSHA256 string }
		Icon          struct{ Path, Hex string }
	}
	if err := json.Unmarshal(read("..", "..", "tests", "oracle", upstream.SillyTavernVersion, "byaf-icons.json"), &capture); err != nil {
		t.Fatal(err)
	}
	if capture.Baseline.Version != upstream.SillyTavernVersion || capture.Baseline.Commit != upstream.SillyTavernCommit {
		t.Fatal("wrong BYAF observation identity")
	}
	var inputs charactersImportFixture
	if err := json.Unmarshal(read("..", "..", "tests", "oracle", "sillytavern-1.19.0-characters-import.json"), &inputs); err != nil {
		t.Fatal(err)
	}
	scenario := inputs.Scenarios["importByaf"]
	if scenario.File == nil {
		t.Fatal("missing valid BYAF archive")
	}
	archive, err := hex.DecodeString(scenario.File.BytesHex)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(archive)
	if hex.EncodeToString(sum[:]) != capture.ArchiveSHA256 {
		t.Fatal("BYAF multipart input differs from stock capture")
	}
	env := newCharactersOracleEnv(t, inputs.Inputs.CookieSecret)
	if err := os.MkdirAll(env.Directories["characters"], 0700); err != nil {
		t.Fatal(err)
	}
	body, ct := buildCharactersMultipart(t, scenario)
	req := httptest.NewRequest(http.MethodPost, scenario.Route, bytes.NewReader(body))
	req.Header.Set("Content-Type", ct)
	req.Header.Set("Cookie", env.Cookie)
	req.Header.Set("X-CSRF-Token", env.Token)
	w := httptest.NewRecorder()
	env.Handler.ServeHTTP(w, req)
	assertCharacterResponse(t, "ordinary BYAF", w, capture.Response)
	root := filepath.Join(env.DataRoot, "default-user")
	card := read(root, filepath.FromSlash(capture.Card.Path))
	_, _, pix := pngPixels(t, card)
	if pix != capture.Card.PixelSHA256 {
		t.Fatalf("primary avatar pixel digest = %s; want %s", pix, capture.Card.PixelSHA256)
	}
	txt, err := readPngCardText(card)
	if err != nil {
		t.Fatal(err)
	}
	var info struct {
		Name string
		Data struct{ Name string }
	}
	if err := json.Unmarshal([]byte(txt), &info); err != nil {
		t.Fatal(err)
	}
	if info.Name != capture.Card.Name || info.Data.Name != capture.Card.DataName {
		t.Fatalf("unexpected embedded card identity: %+v", info)
	}
	if got := hex.EncodeToString(read(root, filepath.FromSlash(capture.Icon.Path))); got != capture.Icon.Hex {
		t.Fatal("stored alternate icon is not byte-identical to stock")
	}
	if _, err := os.Stat(filepath.Join(env.Directories["characters"], "Byaf Display")); !os.IsNotExist(err) {
		t.Fatalf("unexpected alternate-icon directory named after display filename: %v", err)
	}
}
