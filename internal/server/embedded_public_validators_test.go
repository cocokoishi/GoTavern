package server

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

func TestEmbeddedChatScriptRevalidation(t *testing.T) {
	root := t.TempDir()
	server := httptest.NewServer(NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: root, DataRoot: t.TempDir()}))
	defer server.Close()
	client := rawCompressionClient(t)
	defer client.CloseIdleConnections()
	request := func(method string, headers map[string]string) compressionRawResponse {
		return doCompressionRequest(t, client, server.URL, method, "/scripts/chats.js", headers, "")
	}
	content, err := upstream.Assets.ReadFile("public/scripts/chats.js")
	if err != nil {
		t.Fatal(err)
	}
	tag := fmt.Sprintf(`W/"sha256-%x"`, sha256.Sum256(content))
	for _, enc := range []string{"identity", "gzip"} {
		plain := request("GET", map[string]string{"Accept-Encoding": enc})
		got := plain.header.Get("Content-Encoding")
		if plain.status != 200 || (enc == "gzip" && got != "gzip") || (enc == "identity" && got != "") || plain.header.Get("ETag") != tag || plain.header.Get("Last-Modified") != "" || !strings.Contains(plain.header.Get("Vary"), "Accept-Encoding") || !bytes.Equal(decodeCompressedBody(t, got, plain.raw), content) {
			t.Fatalf("embedded %s: %d %v", enc, plain.status, plain.header)
		}
		for _, method := range []string{"GET", "HEAD"} {
			hit := request(method, map[string]string{"If-None-Match": tag, "Accept-Encoding": enc})
			if hit.status != 304 || len(hit.raw) != 0 || hit.header.Get("ETag") != tag || hit.header.Get("Last-Modified") != "" || hit.header.Get("Content-Encoding") != "" {
				t.Fatalf("conditional %s/%s: %d %v", method, enc, hit.status, hit.header)
			}
		}
	}
	forced := request("GET", map[string]string{"If-None-Match": tag, "Accept-Encoding": "identity", "Cache-Control": "no-cache"})
	if forced.status != 200 || !bytes.Equal(forced.raw, content) {
		t.Fatalf("forced reload: %d %v", forced.status, forced.header)
	}
	stale := `W/"sha256-unrelated"`
	partial := request("GET", map[string]string{"Range": "bytes=5-15"})
	if partial.status != 206 || !bytes.Equal(partial.raw, content[5:16]) || partial.header.Get("ETag") != tag {
		t.Fatalf("partial: %d %v", partial.status, partial.header)
	}
	full := request("GET", map[string]string{"Range": "bytes=5-15", "If-Range": stale})
	if full.status != 200 || !bytes.Equal(full.raw, content) {
		t.Fatalf("stale range: %d", full.status)
	}
	target := filepath.Join(root, "public", "scripts", "chats.js")
	if err = os.MkdirAll(filepath.Dir(target), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(target, content, 0644); err != nil {
		t.Fatal(err)
	}
	disk := request("GET", map[string]string{"If-None-Match": tag})
	diskTag := disk.header.Get("ETag")
	if disk.status != 200 || diskTag == "" || diskTag == tag || disk.header.Get("Last-Modified") == "" || !bytes.Equal(disk.raw, content) {
		t.Fatalf("restored disk: %d %v", disk.status, disk.header)
	}
	if err = os.Remove(target); err != nil {
		t.Fatal(err)
	}
	back := request("GET", map[string]string{"If-None-Match": diskTag})
	if back.status != 200 || back.header.Get("ETag") != tag || back.header.Get("Last-Modified") != "" || !bytes.Equal(back.raw, content) {
		t.Fatalf("embedded again: %d %v", back.status, back.header)
	}
}

func BenchmarkEmbeddedPublicTagLookup(b *testing.B) {
	tags := embeddedPublicTags()
	if tags["scripts/chats.js"] == "" {
		b.Fatal("missing tag")
	}
	b.ReportAllocs()
	for b.Loop() {
		_ = embeddedPublicTags()["scripts/chats.js"]
	}
}
