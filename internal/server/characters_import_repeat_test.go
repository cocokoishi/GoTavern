package server

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// The first request comes from the historical CharX capture. Its expected
// observations, and those of the second valid upload, are recorded on 1.19.1.
func TestCharXRepeatImportKeepsCardIdentityAndSharesAuxiliaryAssets(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", "sillytavern-1.19.0-characters-import.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture charactersImportFixture
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	type expectedAsset struct {
		Path   string
		SHA256 string
	}
	type expectedResponse struct {
		Status   int
		FileName string
	}
	var upstream struct {
		SchemaVersion int
		Baseline      struct {
			Version string
			Commit  string
		}
		Responses          []expectedResponse
		AssetsBefore       []expectedAsset
		AssetsAfter        []expectedAsset
		FirstCardUnchanged bool
		CardNames          []string
	}
	raw, err = os.ReadFile(filepath.Join("..", "..", "tests", "oracle", "1.19.1", "charx-repeat.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &upstream); err != nil {
		t.Fatal(err)
	}
	if upstream.SchemaVersion != 1 || upstream.Baseline.Version != "1.19.1" ||
		upstream.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" ||
		len(upstream.Responses) != 2 || len(upstream.CardNames) != 2 || !upstream.FirstCardUnchanged {
		t.Fatalf("incomplete 1.19.1 ordinary CharX capture: %+v", upstream.Baseline)
	}
	scenario := fixture.Scenarios["importCharX"]
	if scenario.File == nil {
		t.Fatal("missing recorded CharX archive")
	}
	env := newCharactersOracleEnv(t, fixture.Inputs.CookieSecret)
	if err := os.MkdirAll(env.Directories["characters"], 0700); err != nil {
		t.Fatal(err)
	}
	upload := func(want expectedResponse) {
		t.Helper()
		body, ct := buildCharactersMultipart(t, scenario)
		req := httptest.NewRequest(http.MethodPost, scenario.Route, bytes.NewReader(body))
		req.Header.Set("Content-Type", ct)
		req.Header.Set("Cookie", env.Cookie)
		req.Header.Set("X-CSRF-Token", env.Token)
		resp := httptest.NewRecorder()
		env.Handler.ServeHTTP(resp, req)
		if resp.Code != want.Status || resp.Body.String() != `{"file_name":"`+want.FileName+`"}` {
			t.Fatalf("import %s: %d %s", want.FileName, resp.Code, resp.Body.String())
		}
	}
	read := func(name string) []byte {
		t.Helper()
		v, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	// Repack the same ordinary archive with the replacement sprite from the 1.19.1 Oracle.
	archive, err := hex.DecodeString(scenario.File.BytesHex)
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		t.Fatal(err)
	}
	members := map[string][]byte{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		members[f.Name] = b
	}
	root := env.Directories["characters"]
	images := env.Directories["userImages"]
	aux := map[string]string{
		filepath.Join(root, "CharX Hero", "happy.png"):               "assets/sprite/happy.png",
		filepath.Join(root, "CharX Hero", "sad-face.png"):            "assets/sprite/sad.png",
		filepath.Join(root, "CharX Hero", "backgrounds", "bg_1.png"): "assets/bg/bg one.png",
		filepath.Join(images, "CharX Hero", "note_image.png"):        "assets/misc/note.png",
	}
	verifyAssets := func(expected []expectedAsset) {
		t.Helper()
		if len(expected) != len(aux) {
			t.Fatalf("upstream observed %d auxiliary files, expected %d", len(expected), len(aux))
		}
		seen := make(map[string]bool, len(aux))
		for _, item := range expected {
			name := filepath.Join(env.DataRoot, "default-user", filepath.FromSlash(item.Path))
			if _, ok := aux[name]; !ok || seen[name] {
				t.Fatalf("unexpected upstream auxiliary file %q", item.Path)
			}
			seen[name] = true
			digest := sha256.Sum256(read(name))
			if hex.EncodeToString(digest[:]) != item.SHA256 {
				t.Fatalf("%s differs from 1.19.1 recording: %x", item.Path, digest)
			}
		}
		for target, member := range aux {
			if len(members[member]) == 0 || !bytes.Equal(read(target), members[member]) {
				t.Fatalf("unexpected bytes in %s", target)
			}
		}
	}
	upload(upstream.Responses[0])
	verifyAssets(upstream.AssetsBefore)
	firstFile := filepath.Join(root, "CharX Hero.png")
	first := read(firstFile)
	// tinyPng(130) as recorded by the real 1.19.1 repeat-import probe.
	replacement, err := hex.DecodeString("89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a7300000019494441547801010e00f1ff008283848586870088898a8b8c8d2be3065b708a687b0000000049454e44ae426082")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(members["assets/sprite/happy.png"], replacement) {
		t.Fatal("second sprite must differ")
	}
	members["assets/sprite/happy.png"] = replacement
	var packed bytes.Buffer
	zw := zip.NewWriter(&packed)
	for _, f := range zr.File {
		w, err := zw.Create(f.Name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = w.Write(members[f.Name]); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	scenario.File.BytesHex = hex.EncodeToString(packed.Bytes())
	upload(upstream.Responses[1])
	verifyAssets(upstream.AssetsAfter)
	if !bytes.Equal(read(firstFile), first) {
		t.Fatal("second upload modified first card")
	}
	for i, name := range []string{"CharX Hero.png", "CharX Hero1.png"} {
		txt, err := readPngCardText(read(filepath.Join(root, name)))
		if err != nil {
			t.Fatal(err)
		}
		var card struct {
			Name string
			Data struct {
				Name                  string
				ProbeUnknownDataField struct{ Keep bool }
			}
		}
		if err := json.Unmarshal([]byte(txt), &card); err != nil {
			t.Fatal(err)
		}
		if card.Name != upstream.CardNames[i] || card.Data.Name != upstream.CardNames[i] || !card.Data.ProbeUnknownDataField.Keep {
			t.Fatalf("wrong embedded card in %s: %+v", name, card)
		}
	}
	for _, base := range []string{root, images} {
		if _, err := os.Stat(filepath.Join(base, "CharX Hero1")); !os.IsNotExist(err) {
			t.Fatalf("unexpected duplicate asset folder under %s: %v", base, err)
		}
	}
}
