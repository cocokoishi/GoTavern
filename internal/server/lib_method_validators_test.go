package server

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

func TestStockLibMethodValidators(t *testing.T) {
	var f struct {
		Baseline     struct{ Version, Commit string }
		PublicSHA256 string
		Cases        []struct {
			Method, Validator, BodySHA256 string
			Headers                       map[string]string
			Length                        *string
			Status, BodyBytes             int
		}
	}
	evidence, err := os.ReadFile("../../tests/oracle/1.19.1/lib-method-validators.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(evidence, &f); err != nil || f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || len(f.Cases) != 6 {
		t.Fatal("wrong stock evidence", err)
	}
	install := t.TempDir()
	source, err := upstream.Assets.ReadFile("public/lib.js")
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(source)) != f.PublicSHA256 {
		t.Fatal("wrong entry source", err)
	}
	if err = os.Mkdir(filepath.Join(install, "public"), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(install, "public", "lib.js"), source, 0644); err != nil {
		t.Fatal(err)
	}
	for _, useDisk := range []bool{true, false} {
		root := t.TempDir()
		if useDisk {
			root = install
		}
		for _, accounts := range []bool{false, true} {
			t.Run(fmt.Sprintf("disk=%t/accounts=%t/anonymous", useDisk, accounts), func(t *testing.T) {
				h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: root, DataRoot: t.TempDir(), AccountsEnabled: accounts})
				tags := map[string]string{}
				for _, c := range f.Cases {
					req := httptest.NewRequest(c.Method, "/lib.js", nil)
					if c.Validator != "none" {
						tag := tags[c.Validator]
						if tag == "" {
							t.Fatalf("no %s validator", c.Validator)
						}
						req.Header.Set("If-None-Match", tag)
					}
					r := httptest.NewRecorder()
					h.ServeHTTP(r, req)
					length := ""
					if c.Length != nil {
						length = *c.Length
					}
					for _, key := range []string{"cache-control", "accept-ranges", "content-type"} {
						if got := r.Header().Get(key); got != c.Headers[key] {
							t.Fatalf("%s %s %s: got %q want %q", c.Method, c.Validator, key, got, c.Headers[key])
						}
					}
					if r.Code != c.Status || r.Header().Get("Content-Length") != length || r.Body.Len() != c.BodyBytes || fmt.Sprintf("%x", sha256.Sum256(r.Body.Bytes())) != c.BodySHA256 {
						t.Fatalf("%s tag=%s: got %d length=%s body=%d; want %d length=%s body=%d", c.Method, c.Validator, r.Code, r.Header().Get("Content-Length"), r.Body.Len(), c.Status, length, c.BodyBytes)
					}
					if c.Validator == "none" {
						tags[strings.ToLower(c.Method)] = r.Header().Get("ETag")
					}
				}
			})
		}
	}
}
