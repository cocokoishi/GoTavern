package server

// SAME-HOST, SAME-INPUT BEFORE/AFTER FOR THE COMPRESSION MIDDLEWARE (M3).
//
// BEFORE = the current shipped behaviour: the server ignores Accept-Encoding and serves the identity bytes.
// AFTER  = the same handler with the client offering gzip, which exercises pinnedCompressionMiddleware.
// Both modes drive the SAME 229-request page load through the SAME handler on the SAME host, so the difference
// is the middleware and nothing else. "Before" is not a stashed build: the identity response is what this
// server produced before the middleware existed, byte for byte.
//
// The 229 requests are the recorded page load in docs/frontend-startup-calls.md ("Requests observed during page
// load: 229", 223 GET + 6 POST). The test refuses to run if the document no longer lists 229 rows, so the
// workload cannot silently shrink.
//
// The test asserts the OBSERVABLE, not a wall-clock budget: every gzip response decodes successfully,
// the page-load wire total shrinks materially, a non-compressible image stays identity, and selected release assets
// match their exact pinned bytes. The benchmarks record wire bytes/op and allocations/op so a regression is
// visible as a number.

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/internal/startup"
)

var frontendStartupCallPattern = regexp.MustCompile("^\\| (GET|POST) \\| `([^`]+)` \\|")

type pageLoadRequest struct {
	method string
	path   string
}

// pinnedPageLoadRequests reads the recorded 229-request page load (method + path).
func pinnedPageLoadRequests(tb testing.TB) []pageLoadRequest {
	tb.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "docs", "frontend-startup-calls.md"))
	if err != nil {
		tb.Fatal(err)
	}
	requests := make([]pageLoadRequest, 0, 229)
	for _, line := range strings.Split(string(raw), "\n") {
		if match := frontendStartupCallPattern.FindStringSubmatch(line); match != nil {
			requests = append(requests, pageLoadRequest{method: match[1], path: match[2]})
		}
	}
	if len(requests) != 229 {
		tb.Fatalf("docs/frontend-startup-calls.md lists %d page-load rows, the recorded page load is 229", len(requests))
	}
	return requests
}

func newCompressionBenchHandler(tb testing.TB) http.Handler {
	tb.Helper()
	root := tb.TempDir()
	dataRoot := filepath.Join(root, "data")
	if err := os.MkdirAll(dataRoot, 0o755); err != nil {
		tb.Fatal(err)
	}
	accountJSON, err := marshalNodeJSON(map[string]any{
		"handle": "default-user", "name": "Compression Bench", "created": 1700000000000,
		"password": "", "admin": true, "enabled": true, "salt": "",
	})
	if err != nil {
		tb.Fatal(err)
	}
	if err := startup.SetNodePersistRecord(dataRoot, userStoragePrefix+"default-user", accountJSON); err != nil {
		tb.Fatal(err)
	}
	const cookieSecret = "gotavern-compression-bench-cookie-secret"
	if err := os.WriteFile(filepath.Join(dataRoot, "cookie-secret.txt"), []byte(cookieSecret), 0o600); err != nil {
		tb.Fatal(err)
	}
	if _, err := startup.EnsureDirectories(root, dataRoot, []string{"default-user"}); err != nil {
		tb.Fatal(err)
	}
	// A settings document so /api/settings/get answers 200 rather than the pinned missing-settings 500.
	userRoot := filepath.Join(dataRoot, "default-user")
	if err := os.WriteFile(filepath.Join(userRoot, "settings.json"), []byte("{}\n"), 0o600); err != nil {
		tb.Fatal(err)
	}
	return NewHTTPHandlerWithOptions(HTTPHandlerOptions{
		InstallRoot: root, DataRoot: dataRoot, CookieSecret: cookieSecret, AccountsEnabled: true,
	})
}

// loginPageLoad performs the product's own CSRF+login handshake for the page load's POST rows.
func loginPageLoad(tb testing.TB, client *http.Client, origin string) (cookie, token string) {
	tb.Helper()
	csrfResponse, err := client.Get(origin + "/csrf-token")
	if err != nil {
		tb.Fatal(err)
	}
	csrfBody, _ := io.ReadAll(csrfResponse.Body)
	csrfResponse.Body.Close()
	var csrf struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(csrfBody, &csrf); err != nil {
		tb.Fatal(err)
	}
	loginRequest, _ := http.NewRequest(http.MethodPost, origin+"/api/users/login", strings.NewReader(`{"handle":"default-user","password":""}`))
	loginRequest.Header.Set("Content-Type", "application/json")
	loginRequest.Header.Set("X-CSRF-Token", csrf.Token)
	loginRequest.Header.Set("Cookie", cookiePair(csrfResponse.Cookies()))
	loginResponse, err := client.Do(loginRequest)
	if err != nil {
		tb.Fatal(err)
	}
	io.Copy(io.Discard, loginResponse.Body)
	loginResponse.Body.Close()
	if loginResponse.StatusCode != http.StatusOK {
		tb.Fatalf("page-load login = %d", loginResponse.StatusCode)
	}
	return cookiePair(loginResponse.Cookies()), csrf.Token
}

// fetchPageLoad drives the 229 requests once, returning the wire total and the decoded total.
func fetchPageLoad(tb testing.TB, handler http.Handler, acceptEncoding string) (wireBytes int, decodedBytes int, compressed int) {
	tb.Helper()
	server := httptest.NewServer(handler)
	defer server.Close()
	client := &http.Client{Transport: &http.Transport{DisableCompression: true}}
	cookie, token := loginPageLoad(tb, client, server.URL)
	for _, entry := range pinnedPageLoadRequests(tb) {
		var body io.Reader
		if entry.method == http.MethodPost {
			body = strings.NewReader("{}")
		}
		request, err := http.NewRequest(entry.method, server.URL+entry.path, body)
		if err != nil {
			tb.Fatal(err)
		}
		request.Header.Set("Cookie", cookie)
		request.Header.Set("X-CSRF-Token", token)
		if entry.method == http.MethodPost {
			request.Header.Set("Content-Type", "application/json")
		}
		if acceptEncoding != "" {
			request.Header.Set("Accept-Encoding", acceptEncoding)
		}
		response, err := client.Do(request)
		if err != nil {
			tb.Fatalf("%s %s: %v", entry.method, entry.path, err)
		}
		raw, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil {
			tb.Fatalf("%s %s body: %v", entry.method, entry.path, err)
		}
		wireBytes += len(raw)
		decoded := raw
		if strings.EqualFold(response.Header.Get("Content-Encoding"), "gzip") {
			compressed++
			reader, err := gzip.NewReader(bytes.NewReader(raw))
			if err != nil {
				tb.Fatalf("%s %s claims gzip but does not decode: %v", entry.method, entry.path, err)
			}
			decoded, err = io.ReadAll(reader)
			reader.Close()
			if err != nil {
				tb.Fatalf("%s %s decode: %v", entry.method, entry.path, err)
			}
		}
		decodedBytes += len(decoded)
	}
	return wireBytes, decodedBytes, compressed
}

func TestPageLoadCompressionReducesWireBytesTransparently(t *testing.T) {
	handler := newCompressionBenchHandler(t)
	identityWire, identityDecoded, compressedIdentity := fetchPageLoad(t, handler, "")
	if compressedIdentity != 0 {
		t.Fatalf("the identity page load compressed %d responses", compressedIdentity)
	}
	gzipWire, gzipDecoded, compressed := fetchPageLoad(t, handler, "gzip, deflate")
	if gzipDecoded != identityDecoded {
		t.Fatalf("the compressed page load decodes to %d bytes, identity is %d: compression changed the bytes", gzipDecoded, identityDecoded)
	}
	if compressed == 0 {
		t.Fatal("no response in the page load was compressed")
	}
	if gzipWire >= identityWire {
		t.Fatalf("the compressed page load is not smaller (%d >= %d wire bytes)", gzipWire, identityWire)
	}
	if gzipWire*2 >= identityWire {
		t.Fatalf("the compressed page load saved less than 50%% (%d wire vs %d identity): expected the static assets to compress materially", gzipWire, identityWire)
	}
	t.Logf("229-request page load: identity wire %d bytes -> gzip wire %d bytes (%.1f%% saved), %d responses compressed, decoded byte totals equal (%d)",
		identityWire, gzipWire, 100*(1-float64(gzipWire)/float64(identityWire)), compressed, gzipDecoded)

	// The totals above cannot distinguish equal-length substitutions. Check individual
	// release assets against the pinned bytes on disk, NOT a second HTTP response.
	// Observed on the 1.19.0 checkout with its own compression() + express.static(public)
	// stack: JS negotiates gzip; PNG stays identity. Both honor HEAD, ranges and If-None-Match:*.
	// Use the vendored asset bytes rather than pinning a particular length across frontend updates.
	for _, asset := range []struct {
		path, mime string
		text       bool
	}{
		{"/scripts/chats.js", "application/javascript; charset=UTF-8", true},
		{"/img/default-expressions/admiration.png", "image/png", false},
	} {
		want, err := os.ReadFile(filepath.Join("..", "..", "upstream", "public", asset.path[1:]))
		if err != nil {
			t.Fatal(err)
		}
		for _, tc := range []struct {
			name, method, ae, rang string
			status                 int
			start, end             int
			conditional            bool
		}{
			{"identity", "GET", "identity", "", 200, 0, len(want), false},
			{"gzip", "GET", "gzip", "", 200, 0, len(want), false},
			{"gzip-disabled", "GET", "gzip;q=0, identity", "", 200, 0, len(want), false},
			{"head", "HEAD", "identity", "", 200, 0, len(want), false},
			{"first-byte", "GET", "identity", "bytes=0-0", 206, 0, 1, false},
			{"suffix", "GET", "identity", "bytes=-9", 206, len(want) - 9, len(want), false},
			{"head-range", "HEAD", "identity", "bytes=10-19", 206, 10, 20, false},
			{"already-cached", "GET", "identity", "", 304, 0, 0, true},
		} {
			t.Run(asset.path[1:]+"/"+tc.name, func(t *testing.T) {
				req := httptest.NewRequest(tc.method, asset.path, nil)
				req.Header.Set("Accept-Encoding", tc.ae)
				if tc.rang != "" {
					req.Header.Set("Range", tc.rang)
				}
				if tc.conditional {
					req.Header.Set("If-None-Match", "*")
				}
				rec := httptest.NewRecorder()
				handler.ServeHTTP(rec, req)
				if rec.Code != tc.status {
					t.Fatalf("status %d, want %d", rec.Code, tc.status)
				}
				raw := rec.Body.Bytes()
				mime, clen, crange, enc := asset.mime, strconv.Itoa(tc.end-tc.start), "", ""
				if tc.status == 206 {
					crange = fmt.Sprintf("bytes %d-%d/%d", tc.start, tc.end-1, len(want))
				}
				expected := want[tc.start:tc.end]
				if tc.method == "HEAD" || tc.status == 304 {
					expected = nil
				}
				if tc.status == 304 {
					mime, clen = "", ""
				}
				if tc.ae == "gzip" && asset.text {
					enc, clen = "gzip", ""
				}
				for key, val := range map[string]string{"Content-Encoding": enc, "Content-Type": mime, "Content-Length": clen, "Content-Range": crange, "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=0"} {
					if got := rec.Result().Header.Get(key); got != val {
						t.Errorf("%s = %q; want %q", key, got, val)
					}
				}
				if enc == "gzip" {
					r, err := gzip.NewReader(bytes.NewReader(raw))
					if err != nil {
						t.Fatal(err)
					}
					defer r.Close()
					raw, err = io.ReadAll(r)
					if err != nil {
						t.Fatal(err)
					}
				}
				if !bytes.Equal(raw, expected) {
					t.Fatalf("decoded asset differs from pinned bytes (got %d bytes, want %d)", len(raw), len(expected))
				}
			})
		}
	}
}

func BenchmarkPageLoadIdentity(b *testing.B) {
	handler := newCompressionBenchHandler(b)
	pageRequests := pinnedPageLoadRequests(b)
	b.ReportAllocs()
	b.ResetTimer()
	total := 0
	for i := 0; i < b.N; i++ {
		for _, entry := range pageRequests {
			request := httptest.NewRequest(entry.method, entry.path, nil)
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, request)
			total += recorder.Body.Len()
		}
	}
	b.ReportMetric(float64(total)/float64(b.N), "wire-B/op")
}

func BenchmarkPageLoadGzip(b *testing.B) {
	benchmarkCompressedPage(b, "gzip, deflate")
}

func BenchmarkPageLoadBrotli(b *testing.B) {
	benchmarkCompressedPage(b, "gzip, deflate, br")
}

func benchmarkCompressedPage(b *testing.B, offer string) {
	handler := newCompressionBenchHandler(b)
	pageRequests := pinnedPageLoadRequests(b)
	b.ReportAllocs()
	b.ResetTimer()
	total := 0
	for i := 0; i < b.N; i++ {
		for _, entry := range pageRequests {
			request := httptest.NewRequest(entry.method, entry.path, nil)
			request.Header.Set("Accept-Encoding", offer)
			recorder := httptest.NewRecorder()
			handler.ServeHTTP(recorder, request)
			total += recorder.Body.Len()
		}
	}
	b.ReportMetric(float64(total)/float64(b.N), "wire-B/op")
}

// BenchmarkScriptJSCompressed isolates the largest asset: the page-load benchmark's shape depends on the 229
// requests, and a regression in one asset would be diluted by them.
func BenchmarkScriptJSCompressed(b *testing.B) {
	handler := newCompressionBenchHandler(b)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		request := httptest.NewRequest(http.MethodGet, "/script.js", nil)
		request.Header.Set("Accept-Encoding", "gzip, deflate")
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
	}
}
