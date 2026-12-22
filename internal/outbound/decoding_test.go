package outbound

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/upstream"
)

type observedBody struct {
	io.ReadCloser
	entered chan struct{}
	once    sync.Once
	closes  atomic.Int32
}

func (s *observedBody) Read(p []byte) (int, error) {
	s.once.Do(func() { close(s.entered) })
	return s.ReadCloser.Read(p)
}

func (s *observedBody) Close() error {
	s.closes.Add(1)
	return s.ReadCloser.Close()
}

func codingReply(source io.ReadCloser, encoding string) (*http.Response, *observedBody) {
	tracked := &observedBody{ReadCloser: source, entered: make(chan struct{})}
	header := http.Header{"Content-Encoding": {encoding}, "Content-Length": {"42"}, "X-Extra": {"retained"}}
	return &http.Response{StatusCode: 200, Header: header, Body: tracked, ContentLength: 42}, tracked
}

// These are Node-produced compressed bytes and the actual browser response,
// independently recorded on stock. The JSON error projection, held-open
// stream and remote disconnect need the live check-provider-codings driver.
func TestStockProviderResponseCodings(t *testing.T) {
	var fixture struct {
		Baseline struct{ Version, Commit string }
		Rows     []struct {
			ID      string
			Encoded []byte
			Browser struct{ Body string }
		}
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "compat", "provider-codings", "stock.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.Baseline.Version != upstream.SillyTavernVersion || fixture.Baseline.Commit != upstream.SillyTavernCommit {
		t.Fatalf("wrong stock coding pin %+v", fixture.Baseline)
	}
	codings := map[string]string{
		"json-gzip": "gzip", "json-x-gzip": "x-gzip", "json-deflate": "deflate",
		"json-raw": "deflate", "json-x-deflate": "x-deflate", "json-br": "br",
		"json-identity": "identity", "override-identity": "identity", "override-br": "br",
		"stream-unauthorized": "br", "proxy-raw": "deflate", "proxy-wrapped": "deflate",
	}
	for _, row := range fixture.Rows {
		encoding, ok := codings[row.ID]
		if !ok {
			switch row.ID {
			case "quota-br", "stream-br", "abort-br":
				continue
			}
			t.Fatalf("unexpected or duplicate stock case %q", row.ID)
		}
		delete(codings, row.ID)
		t.Run(row.ID, func(t *testing.T) {
			if len(row.Encoded) == 0 || row.Browser.Body == "" || (encoding != "identity" && string(row.Encoded) == row.Browser.Body) {
				t.Fatal("empty or non-discriminating stock bytes")
			}
			reply, source := codingReply(io.NopCloser(bytes.NewReader(row.Encoded)), encoding)
			if row.ID == "stream-unauthorized" {
				reply.StatusCode = 401
			}
			body, err := DecodeResponseBody(reply, http.MethodPost)
			if err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(body)
			if err != nil || string(got) != row.Browser.Body {
				t.Fatalf("%s decoded %q, stock %q, err %v", encoding, got, row.Browser.Body, err)
			}
			if err := body.Close(); err != nil || source.closes.Load() != 1 {
				t.Fatalf("closed %d times: %v", source.closes.Load(), err)
			}
			if reply.Header.Get("X-Extra") != "retained" {
				t.Fatal("unrelated headers changed")
			}
			if encoding != "identity" && (reply.Header.Get("Content-Encoding") != "" || reply.Header.Get("Content-Length") != "" || !reply.Uncompressed) {
				t.Fatal("decoded reply still advertises the compressed representation")
			}
		})
	}
	if len(codings) > 0 {
		t.Fatalf("missing coding examples %v", codings)
	}
}

// Resource ownership and cancellation are Go invariants. A provider can
// return headers before it writes any payload, including a gzip header.
func TestCloseInterruptsFirstCompressedRead(t *testing.T) {
	for _, coding := range []string{"br", "gzip", "deflate"} {
		t.Run(coding, func(t *testing.T) {
			reader, writer := io.Pipe()
			defer writer.Close()
			watchdog := time.AfterFunc(10*time.Second, func() { _ = writer.Close() })
			defer watchdog.Stop()
			reply, source := codingReply(reader, coding)
			stream, err := DecodeResponseBody(reply, http.MethodPost)
			if err != nil {
				t.Fatal(err)
			}
			select {
			case <-source.entered:
				t.Fatal("decoder read before the caller asked for data")
			default:
			}
			done := make(chan error, 1)
			go func() {
				_, err := stream.Read(make([]byte, 128))
				done <- err
			}()
			select {
			case <-source.entered:
			case <-time.After(3 * time.Second):
				t.Fatal("first read did not reach the source")
			}
			closed := make(chan struct{})
			go func() {
				_ = stream.Close()
				_ = stream.Close()
				close(closed)
			}()
			select {
			case <-closed:
			case <-time.After(3 * time.Second):
				t.Fatal("closing a waiting decoder blocked")
			}
			if err := <-done; err == nil || source.closes.Load() != 1 {
				t.Fatalf("interrupted read = %v, underlying closes = %d", err, source.closes.Load())
			}
		})
	}
}

func TestCompressedBodyErrorsAndBodylessReplies(t *testing.T) {
	for _, coding := range []string{"br", "gzip", "deflate", "unrecognized"} {
		t.Run(coding, func(t *testing.T) {
			bad := func() (*http.Response, *observedBody) {
				return codingReply(io.NopCloser(bytes.NewReader(bytes.Repeat([]byte{0xff}, 16))), coding)
			}
			reply, source := bad()
			s, err := DecodeResponseBody(reply, http.MethodGet)
			if err == nil {
				_, err = io.ReadAll(s)
				_ = s.Close()
			}
			if err == nil || !strings.Contains(err.Error(), "content-encoding") || source.closes.Load() != 1 {
				t.Fatalf("corrupt reply = %v, underlying closes = %d", err, source.closes.Load())
			}
			for _, status := range []int{200, 204, 304} {
				reply, source := bad()
				reply.StatusCode = status
				method := http.MethodGet
				if status == 200 {
					method = http.MethodHead
				}
				body, err := DecodeResponseBody(reply, method)
				if err != nil || body != source || reply.Header.Get("Content-Encoding") != coding {
					t.Fatalf("attempted to decode a %s %d response", method, status)
				}
				_ = body.Close()
			}
		})
	}
}
