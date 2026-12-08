package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOrdinaryGalleryLifecycle(t *testing.T) {
	type reply struct {
		Status            int
		ContentType, Body string
	}
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var tape struct {
				SchemaVersion                         int
				Baseline                              struct{ Version, Commit string }
				URI                                   string
				Requests                              struct{ List, Upload, Remove string }
				Before, Upload, Listed, Remove, After reply
				Read                                  struct {
					Status, Bytes       int
					ContentType, SHA256 string
				}
				Disk struct{ EqualsUploaded, ExistsAfterDelete bool }
			}
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "gallery-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(raw, &tape); err != nil {
				t.Fatal(err)
			}
			if tape.SchemaVersion != 1 || tape.Baseline.Version != version || tape.Baseline.Commit != commit || tape.URI != "/user/images/GalleryFixture/Sky.png" {
				t.Fatal("wrong gallery capture")
			}
			var input struct{ Image string }
			if err := json.Unmarshal([]byte(tape.Requests.Upload), &input); err != nil {
				t.Fatal(err)
			}
			original, err := base64.StdEncoding.DecodeString(input.Image)
			if err != nil {
				t.Fatal(err)
			}
			pixel, err := png.Decode(bytes.NewReader(original))
			if err != nil || pixel.Bounds().Dx() != 1 || pixel.Bounds().Dy() != 1 {
				t.Fatal("invalid 1x1 PNG")
			}
			data := t.TempDir()
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: t.TempDir(), DataRoot: data, CookieSecret: "synthetic-gallery-cookie-secret"})
			session := httptest.NewRecorder()
			h.ServeHTTP(session, httptest.NewRequest(http.MethodGet, "/csrf-token", nil))
			var csrf struct{ Token string }
			if err := json.Unmarshal(session.Body.Bytes(), &csrf); err != nil || session.Code != 200 || csrf.Token == "" {
				t.Fatal("gallery CSRF session initialization failed")
			}
			do := func(method, route, body string) *httptest.ResponseRecorder {
				req := httptest.NewRequest(method, route, strings.NewReader(body))
				for _, c := range session.Result().Cookies() {
					req.AddCookie(c)
				}
				if method == http.MethodPost {
					req.Header.Set("X-CSRF-Token", csrf.Token)
					req.Header.Set("Content-Type", "application/json")
				}
				r := httptest.NewRecorder()
				h.ServeHTTP(r, req)
				return r
			}
			post := func(route, body string, want reply) {
				t.Helper()
				r := do(http.MethodPost, route, body)
				if got := (reply{r.Code, r.Header().Get("Content-Type"), r.Body.String()}); got != want || want.Status != 200 {
					t.Fatalf("%s: got %+v; stock %+v", route, got, want)
				}
			}
			post("/api/images/list", tape.Requests.List, tape.Before)
			post("/api/images/upload", tape.Requests.Upload, tape.Upload)
			post("/api/images/list", tape.Requests.List, tape.Listed)
			r := do(http.MethodGet, tape.URI, "")
			if r.Code != tape.Read.Status || r.Header().Get("Content-Type") != tape.Read.ContentType || r.Body.Len() != tape.Read.Bytes || fmt.Sprintf("%x", sha256.Sum256(r.Body.Bytes())) != tape.Read.SHA256 || !bytes.Equal(r.Body.Bytes(), original) {
				t.Fatalf("static gallery read differs: %d, %q, %d bytes", r.Code, r.Header().Get("Content-Type"), r.Body.Len())
			}
			file := filepath.Join(data, "default-user", "user", "images", "GalleryFixture", "Sky.png")
			saved, err := os.ReadFile(file)
			if err != nil || !tape.Disk.EqualsUploaded || !bytes.Equal(saved, original) {
				t.Fatalf("unexpected persisted PNG: %v", err)
			}
			post("/api/images/delete", tape.Requests.Remove, tape.Remove)
			post("/api/images/list", tape.Requests.List, tape.After)
			if _, err := os.Stat(file); !os.IsNotExist(err) || tape.Disk.ExistsAfterDelete {
				t.Fatal("deleted gallery image remains")
			}
		})
	}
}
