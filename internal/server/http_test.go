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
	"reflect"
	"strconv"
	"strings"
	"testing"
)

type freshStartFixture struct {
	Baseline struct {
		Version string `json:"version"`
		Commit  string `json:"commit"`
	} `json:"baseline"`
	HTTP struct {
		Responses map[string]nodeResponse `json:"responses"`
	} `json:"http"`
}

type customNotFoundFixture struct {
	Baseline struct {
		Version string `json:"version"`
		Commit  string `json:"commit"`
	} `json:"baseline"`
	Inputs struct {
		Content string `json:"content"`
	} `json:"inputs"`
	Response struct {
		Headers       map[string]string `json:"headers"`
		Status        int               `json:"status"`
		ContentType   string            `json:"contentType"`
		ContentLength string            `json:"contentLength"`
		Bytes         int               `json:"bytes"`
		SHA256        string            `json:"sha256"`
		Body          string            `json:"body"`
	} `json:"response"`
}

type nodeResponse struct {
	Headers       map[string]string `json:"headers"`
	Status        int               `json:"status"`
	Location      string            `json:"location"`
	ContentType   string            `json:"contentType"`
	ContentLength string            `json:"contentLength"`
	Bytes         int               `json:"bytes"`
	SHA256        string            `json:"sha256"`
	Body          json.RawMessage   `json:"body"`
}

func readFreshStartFixture(t *testing.T) freshStartFixture {
	t.Helper()
	return readFreshStartFixtureAt(t, "sillytavern-1.19.0-fresh-start.json")
}

func readFreshStartFixtureAt(t *testing.T, name string) freshStartFixture {
	t.Helper()
	fixtureBytes, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", filepath.FromSlash(name)))
	if err != nil {
		t.Fatal(err)
	}
	var fixture freshStartFixture
	if err := json.Unmarshal(fixtureBytes, &fixture); err != nil {
		t.Fatal(err)
	}
	return fixture
}

// pinnedUnpinnableResponseHeaders are response headers no fixture can compare:
// their value is a wall-clock measurement or a transport artifact of the host.
//
// X-Response-Time is the pinned response-time middleware's duration
// (src/server-main.js:108). Its value cannot be pinned, so the domain probes
// filter it out of what they record, which is why they could never notice that
// GoTavern omitted the header entirely. Presence is asserted where it genuinely
// can be: the provider-wire differential's headerCoverage rule fails closed
// when a declared normalization rule names a header the backend never sent.
// That check is what found the omission, so this exclusion covers the value
// only, and it is applied once here rather than at every call site.
var pinnedUnpinnableResponseHeaders = map[string]bool{
	"x-response-time": true,
}

func pinnedHeaderIsUnpinnable(name string) bool {
	return pinnedUnpinnableResponseHeaders[strings.ToLower(name)]
}

func assertPinnedHeaders(t *testing.T, got http.Header, want map[string]string) {
	t.Helper()
	normalized := make(map[string]string, len(got))
	for name, values := range got {
		if len(values) == 0 || pinnedHeaderIsUnpinnable(name) {
			continue
		}
		normalized[strings.ToLower(name)] = strings.Join(values, ", ")
	}
	expected := make(map[string]string, len(want))
	for name, value := range want {
		if pinnedHeaderIsUnpinnable(name) {
			continue
		}
		expected[strings.ToLower(name)] = value
	}
	if !reflect.DeepEqual(normalized, expected) {
		t.Fatalf("headers differ from pinned Node oracle:\n got: %#v\nwant: %#v", normalized, expected)
	}
}

func TestPinnedNodeHTTPOracle(t *testing.T) {
	fixture := readFreshStartFixture(t)
	handler := NewHTTPHandler()

	// The neutral static responses can already be checked against both real
	// versions without claiming that Go currently reports the 1.19.1 identity.
	scoped := readFreshStartFixtureAt(t, "1.19.1/fresh-start.json")
	if scoped.Baseline.Version != "1.19.1" || scoped.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" {
		t.Fatalf("wrong scoped Node fixture: %+v", scoped.Baseline)
	}
	for _, test := range []struct {
		name   string
		sample freshStartFixture
	}{
		{"SillyTavern-1.19.0", fixture},
		{"SillyTavern-1.19.1", scoped},
	} {
		t.Run(test.name, func(t *testing.T) {
			sample := test.sample
			for _, requestPath := range []string{"/", "/lib.js", "/__gotavern_missing_route__"} {
				t.Run(requestPath, func(t *testing.T) {
					request := httptest.NewRequest(http.MethodGet, requestPath, nil)
					response := httptest.NewRecorder()
					handler.ServeHTTP(response, request)

					expected := sample.HTTP.Responses[requestPath]
					if response.Code != expected.Status {
						t.Fatalf("status: got %d, Node oracle has %d", response.Code, expected.Status)
					}
					if expected.Headers != nil {
						assertPinnedHeaders(t, response.Header(), expected.Headers)
					}
					if contentType := response.Header().Get("Content-Type"); contentType != expected.ContentType {
						t.Fatalf("Content-Type: got %q, Node oracle has %q", contentType, expected.ContentType)
					}
					body := response.Body.Bytes()
					if len(body) != expected.Bytes {
						t.Fatalf("body size: got %d bytes, Node oracle has %d", len(body), expected.Bytes)
					}
					digest := sha256.Sum256(body)
					if got := hex.EncodeToString(digest[:]); got != expected.SHA256 {
						t.Fatalf("body SHA-256: got %s, Node oracle has %s", got, expected.SHA256)
					}
				})
			}
		})
	}

	t.Run("/version", func(t *testing.T) {
		request := httptest.NewRequest(http.MethodGet, "/version", nil)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		expected := fixture.HTTP.Responses["/version"]
		if response.Code != expected.Status {
			t.Fatalf("status: got %d, Node oracle has %d", response.Code, expected.Status)
		}
		if contentType := response.Header().Get("Content-Type"); contentType != expected.ContentType {
			t.Fatalf("Content-Type: got %q, Node oracle has %q", contentType, expected.ContentType)
		}
		var expectedBody bytes.Buffer
		if err := json.Compact(&expectedBody, expected.Body); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(response.Body.Bytes(), expectedBody.Bytes()) {
			t.Fatalf("response bytes differ from Node oracle:\n got: %s\nwant: %s", response.Body.String(), expectedBody.String())
		}
		if got, want := response.Header().Get("Content-Length"), strconv.Itoa(expectedBody.Len()); got != want {
			t.Fatalf("Content-Length: got %q, want %q", got, want)
		}
	})
}

func TestPinnedNodeHTTPOracleHeadResponses(t *testing.T) {
	handler := NewHTTPHandler()
	for _, requestPath := range []string{"/", "/lib.js", "/version"} {
		t.Run(requestPath, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodHead, requestPath, nil)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != http.StatusOK {
				t.Fatalf("status: got %d, want 200", response.Code)
			}
			if response.Body.Len() != 0 {
				t.Fatalf("HEAD response wrote %d body bytes", response.Body.Len())
			}
			if response.Header().Get("Content-Length") == "" {
				t.Fatal("HEAD response omitted Content-Length")
			}
		})
	}
}

func TestPinnedNodeHTTPOracleHeadNotFoundResponse(t *testing.T) {
	fixture := readFreshStartFixture(t)
	request := httptest.NewRequest(http.MethodHead, "/__gotavern_missing_route__", nil)
	response := httptest.NewRecorder()
	NewHTTPHandler().ServeHTTP(response, request)

	expected := fixture.HTTP.Responses["HEAD /__gotavern_missing_route__"]
	if response.Code != expected.Status {
		t.Fatalf("status: got %d, Node oracle has %d", response.Code, expected.Status)
	}
	assertPinnedHeaders(t, response.Header(), expected.Headers)
	if contentType := response.Header().Get("Content-Type"); contentType != expected.ContentType {
		t.Fatalf("Content-Type: got %q, Node oracle has %q", contentType, expected.ContentType)
	}
	if contentLength := response.Header().Get("Content-Length"); contentLength != expected.ContentLength {
		t.Fatalf("Content-Length: got %q, Node oracle has %q", contentLength, expected.ContentLength)
	}
	body := response.Body.Bytes()
	if len(body) != expected.Bytes {
		t.Fatalf("body size: got %d bytes, Node oracle has %d", len(body), expected.Bytes)
	}
	digest := sha256.Sum256(body)
	if got := hex.EncodeToString(digest[:]); got != expected.SHA256 {
		t.Fatalf("body SHA-256: got %s, Node oracle has %s", got, expected.SHA256)
	}
}

func TestPinnedNodeHTTPOracleCustomDataRootNotFoundPage(t *testing.T) {
	fixtureBytes, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", "sillytavern-1.19.0-custom-404.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture customNotFoundFixture
	if err := json.Unmarshal(fixtureBytes, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.Baseline.Version != "1.19.0" || fixture.Baseline.Commit != "06bde939fb1e9c4c8d8641d810f0a916b5bce127" {
		t.Fatalf("custom 404 oracle baseline = %+v", fixture.Baseline)
	}

	dataRoot := t.TempDir()
	errorPagePath := filepath.Join(dataRoot, "_errors", "url-not-found.html")
	if err := os.MkdirAll(filepath.Dir(errorPagePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(errorPagePath, []byte(fixture.Inputs.Content), 0o644); err != nil {
		t.Fatal(err)
	}
	handler := NewHTTPHandlerWithDataRoot(dataRoot)
	if err := os.WriteFile(errorPagePath, []byte("changed after handler setup"), 0o644); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodGet, "/__gotavern_missing_route__", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != fixture.Response.Status {
		t.Fatalf("status: got %d, Node oracle has %d", response.Code, fixture.Response.Status)
	}
	assertPinnedHeaders(t, response.Header(), fixture.Response.Headers)
	if contentType := response.Header().Get("Content-Type"); contentType != fixture.Response.ContentType {
		t.Fatalf("Content-Type: got %q, Node oracle has %q", contentType, fixture.Response.ContentType)
	}
	if contentLength := response.Header().Get("Content-Length"); contentLength != fixture.Response.ContentLength {
		t.Fatalf("Content-Length: got %q, Node oracle has %q", contentLength, fixture.Response.ContentLength)
	}
	body := response.Body.Bytes()
	if len(body) != fixture.Response.Bytes || string(body) != fixture.Response.Body {
		t.Fatalf("custom 404 body = %q (%d bytes), pinned Node has %q (%d bytes)", body, len(body), fixture.Response.Body, fixture.Response.Bytes)
	}
	digest := sha256.Sum256(body)
	if got := hex.EncodeToString(digest[:]); got != fixture.Response.SHA256 {
		t.Fatalf("body SHA-256: got %s, Node oracle has %s", got, fixture.Response.SHA256)
	}
}

func TestPinnedNodeCallbackRedirectMatchesPinnedServer(t *testing.T) {
	fixture := readFreshStartFixture(t)
	requestPath := "/callback/openrouter?code=a%2Fb&state=probe+state"
	observations := []struct {
		name       string
		accept     string
		fixtureKey string
	}{
		{
			name:       "default accept",
			fixtureKey: "GET " + requestPath,
		},
		{
			name:       "html accept",
			accept:     "text/html",
			fixtureKey: "GET " + requestPath + " (Accept: text/html)",
		},
	}

	for _, observation := range observations {
		t.Run(observation.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, requestPath, nil)
			if observation.accept != "" {
				request.Header.Set("Accept", observation.accept)
			}
			response := httptest.NewRecorder()
			NewHTTPHandler().ServeHTTP(response, request)

			expected := fixture.HTTP.Responses[observation.fixtureKey]
			if response.Code != expected.Status {
				t.Fatalf("status: got %d, Node oracle has %d", response.Code, expected.Status)
			}
			assertPinnedHeaders(t, response.Header(), expected.Headers)
			if location := response.Header().Get("Location"); location != expected.Location {
				t.Fatalf("Location: got %q, Node oracle has %q", location, expected.Location)
			}
			if contentType := response.Header().Get("Content-Type"); contentType != expected.ContentType {
				t.Fatalf("Content-Type: got %q, Node oracle has %q", contentType, expected.ContentType)
			}
			if contentLength := response.Header().Get("Content-Length"); contentLength != expected.ContentLength {
				t.Fatalf("Content-Length: got %q, Node oracle has %q", contentLength, expected.ContentLength)
			}
			var expectedBody string
			if err := json.Unmarshal(expected.Body, &expectedBody); err != nil {
				t.Fatal(err)
			}
			body := response.Body.Bytes()
			if len(body) != expected.Bytes || string(body) != expectedBody {
				t.Fatalf("redirect body = %q (%d bytes), pinned Node has %q (%d bytes)", body, len(body), expectedBody, expected.Bytes)
			}
			digest := sha256.Sum256(body)
			if got := hex.EncodeToString(digest[:]); got != expected.SHA256 {
				t.Fatalf("body SHA-256: got %s, Node oracle has %s", got, expected.SHA256)
			}
		})
	}
}

func TestPinnedNodeDefaultLoginRedirectMatchesPinnedServer(t *testing.T) {
	fixture := readFreshStartFixture(t)
	requestPath := "/login?noauto=1"
	observations := []struct {
		name       string
		accept     string
		fixtureKey string
	}{
		{
			name:       "default accept",
			fixtureKey: "GET " + requestPath,
		},
		{
			name:       "html accept",
			accept:     "text/html",
			fixtureKey: "GET " + requestPath + " (Accept: text/html)",
		},
	}

	for _, observation := range observations {
		t.Run(observation.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, requestPath, nil)
			if observation.accept != "" {
				request.Header.Set("Accept", observation.accept)
			}
			response := httptest.NewRecorder()
			NewHTTPHandler().ServeHTTP(response, request)

			expected := fixture.HTTP.Responses[observation.fixtureKey]
			if response.Code != expected.Status {
				t.Fatalf("status: got %d, Node oracle has %d", response.Code, expected.Status)
			}
			assertPinnedHeaders(t, response.Header(), expected.Headers)
			if location := response.Header().Get("Location"); location != expected.Location {
				t.Fatalf("Location: got %q, Node oracle has %q", location, expected.Location)
			}
			if contentType := response.Header().Get("Content-Type"); contentType != expected.ContentType {
				t.Fatalf("Content-Type: got %q, Node oracle has %q", contentType, expected.ContentType)
			}
			if contentLength := response.Header().Get("Content-Length"); contentLength != expected.ContentLength {
				t.Fatalf("Content-Length: got %q, Node oracle has %q", contentLength, expected.ContentLength)
			}
			var expectedBody string
			if err := json.Unmarshal(expected.Body, &expectedBody); err != nil {
				t.Fatal(err)
			}
			body := response.Body.Bytes()
			if len(body) != expected.Bytes || string(body) != expectedBody {
				t.Fatalf("redirect body = %q (%d bytes), pinned Node has %q (%d bytes)", body, len(body), expectedBody, expected.Bytes)
			}
			digest := sha256.Sum256(body)
			if got := hex.EncodeToString(digest[:]); got != expected.SHA256 {
				t.Fatalf("body SHA-256: got %s, Node oracle has %s", got, expected.SHA256)
			}
		})
	}
}
