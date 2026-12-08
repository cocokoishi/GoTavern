package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

func TestOrdinaryBackgroundListingsMatchStockReleases(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			type observed struct {
				Status      int
				ContentType string
				Bytes       int
				SHA256      string
			}
			var fixture struct {
				Baseline     struct{ Version, Commit string }
				Files        map[string]string
				Main, Repeat observed
			}
			data, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "backgrounds-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(data, &fixture); err != nil {
				t.Fatal(err)
			}
			if fixture.Baseline.Version != version || fixture.Baseline.Commit != commit || len(fixture.Files) != 2 {
				t.Fatal("wrong fixture identity or image count")
			}
			install, root := t.TempDir(), t.TempDir()
			account := dataMaidFixtureAccount{Handle: "default-user", Name: "Background list", Admin: true}
			writeDataMaidAccount(t, root, account, "")
			if _, err := startup.EnsureDirectories(install, root, []string{account.Handle}); err != nil {
				t.Fatal(err)
			}
			const secret = "ordinary-background-synthetic"
			for _, name := range []string{"zebra.gif", "Alpha.png"} {
				raw, err := base64.StdEncoding.DecodeString(fixture.Files[name])
				if err != nil || len(raw) == 0 {
					t.Fatalf("missing input %s", name)
				}
				if err := os.WriteFile(filepath.Join(root, account.Handle, "backgrounds", name), raw, 0600); err != nil {
					t.Fatal(err)
				}
			}
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: root, AccountsEnabled: true, CookieSecret: secret, ImageMetadataThumbnailDimensions: map[string]any{"bg": []any{81, 46}}})
			session := dataMaidLogin(t, h, account)
			for i, want := range []observed{fixture.Main, fixture.Repeat} {
				req := httptest.NewRequest(http.MethodPost, "/api/backgrounds/all", strings.NewReader("{}"))
				req.Header.Set("Cookie", session.cookie)
				req.Header.Set("X-CSRF-Token", session.token)
				req.Header.Set("Content-Type", "application/json")
				res := httptest.NewRecorder()
				h.ServeHTTP(res, req)
				sum := sha256.Sum256(res.Body.Bytes())
				if res.Code != want.Status || res.Header().Get("Content-Type") != want.ContentType || res.Body.Len() != want.Bytes || hex.EncodeToString(sum[:]) != want.SHA256 {
					t.Fatalf("list %d: %d %s %d bytes %x; want %+v; body %s", i+1, res.Code, res.Header().Get("Content-Type"), res.Body.Len(), sum, want, res.Body)
				}
			}
		})
	}
}
