package server

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/upstream"
)

func TestStockChatsStaticValidatorsOnDisk(t *testing.T) {
	var fixture struct {
		Baseline        struct{ Version, Commit string }
		AssetPath       string
		ModifiedSeconds int64
		Cases           []struct {
			Name, Method string
			Headers      map[string]string
			Response     struct {
				Status, Bytes int
				SHA256        string
				Headers       map[string]string
			}
		}
	}
	file := filepath.Join("..", "..", "tests", "oracle", upstream.SillyTavernVersion, "chats-static-validators.json")
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.Baseline.Version != upstream.SillyTavernVersion || fixture.Baseline.Commit != upstream.SillyTavernCommit ||
		fixture.AssetPath != "/scripts/chats.js" || len(fixture.Cases) != 7 {
		t.Fatalf("unexpected bound static observation: %s/%s %s (%d cases)", fixture.Baseline.Version, fixture.Baseline.Commit, fixture.AssetPath, len(fixture.Cases))
	}
	install, data := t.TempDir(), t.TempDir()
	relative := "public/" + strings.TrimPrefix(fixture.AssetPath, "/")
	target := filepath.Join(install, filepath.FromSlash(relative))
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	content, err := upstream.Assets.ReadFile(relative)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, content, 0o644); err != nil {
		t.Fatal(err)
	}
	modified := time.Unix(fixture.ModifiedSeconds, 0)
	if err := os.Chtimes(target, modified, modified); err != nil {
		t.Fatal(err)
	}
	handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data})
	keys := []string{"accept-ranges", "cache-control", "content-type", "content-length", "content-range", "etag", "last-modified"}
	for _, item := range fixture.Cases {
		t.Run(item.Name, func(t *testing.T) {
			req := httptest.NewRequest(item.Method, fixture.AssetPath, nil)
			for name, value := range item.Headers {
				req.Header.Set(name, value)
			}
			reply := httptest.NewRecorder()
			handler.ServeHTTP(reply, req)
			actual := map[string]string{}
			for _, name := range keys {
				if v := reply.Header().Get(name); v != "" {
					actual[name] = v
				}
			}
			if reply.Code != item.Response.Status || reply.Body.Len() != item.Response.Bytes ||
				fmt.Sprintf("%x", sha256.Sum256(reply.Body.Bytes())) != item.Response.SHA256 {
				t.Fatalf("status/bytes/body digest mismatch: %d/%d", reply.Code, reply.Body.Len())
			}
			if !reflect.DeepEqual(actual, item.Response.Headers) {
				t.Fatalf("static headers = %v; stock = %v", actual, item.Response.Headers)
			}
		})
	}
	t.Run("embedded-only is a different cache contract", func(t *testing.T) {
		if err := os.Remove(target); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("GET", fixture.AssetPath, nil)
		req.Header.Set("If-None-Match", fixture.Cases[0].Response.Headers["etag"])
		reply := httptest.NewRecorder()
		handler.ServeHTTP(reply, req)
		if reply.Code != 200 || reply.Header().Get("ETag") != "" || reply.Header().Get("Last-Modified") != "" ||
			fmt.Sprintf("%x", sha256.Sum256(reply.Body.Bytes())) != fixture.Cases[0].Response.SHA256 {
			t.Fatalf("embedded fallback unexpectedly answered %d with disk validators or different bytes", reply.Code)
		}
	})
}
