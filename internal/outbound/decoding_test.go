package outbound

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/iotest"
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
			if err != nil {
				t.Fatal(err)
			}
			payload, readErr := io.ReadAll(s)
			_ = s.Close()
			if coding == "unrecognized" {
				if readErr != nil || !bytes.Equal(payload, bytes.Repeat([]byte{0xff}, 16)) {
					t.Fatalf("opaque reply changed: %x, %v", payload, readErr)
				}
			} else if readErr == nil || !strings.Contains(readErr.Error(), "content-encoding") {
				t.Fatalf("corrupt %s stream = %v", coding, readErr)
			}
			if source.closes.Load() != 1 {
				t.Fatalf("underlying closes = %d", source.closes.Load())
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

type codingObservation struct {
	ID       string
	Fields   []string
	Encoded  []byte
	Requests []struct{ Method string }
	Browser  struct {
		Status     int
		BodyLength int
		BodyBase64 []byte
		BodySHA256 string
	}
}

func codingObservations(t *testing.T, file string) []codingObservation {
	t.Helper()
	var stock struct {
		Baseline struct{ Version, Commit string }
		Rows     []codingObservation
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "compat", "provider-codings", file))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &stock); err != nil {
		t.Fatal(err)
	}
	if stock.Baseline.Version != upstream.SillyTavernVersion || stock.Baseline.Commit != upstream.SillyTavernCommit {
		t.Fatalf("wrong stock coding pin %+v", stock.Baseline)
	}
	return stock.Rows
}

// TestStockProviderCodingFields checks the raw browser bytes from the pinned
// custom and proxy paths. An unknown coding and a corrupt known stream take
// different paths in node-fetch. Only the latter asks a decoder to run.
func TestStockProviderCodingFields(t *testing.T) {
	rows := codingObservations(t, "stock-fields.json")
	// Require both a comma-separated field and separate header lines.
	fields := map[string][]string{
		"json-private":     {"x-private"},
		"stream-private":   {"x-private"},
		"proxy-private":    {"x-private"},
		"proxy-zstd":       {"zstd"},
		"proxy-list":       {"gzip, br"},
		"proxy-repeated":   {"gzip", "br"},
		"proxy-mixed-case": {"GZiP"},
		"json-repeated":    {"gzip", "identity"},
	}
	if len(rows) != len(fields) {
		t.Fatal("incomplete stock content coding observations")
	}
	for _, row := range rows {
		if len(row.Fields) == 0 || !slices.Equal(row.Fields, fields[row.ID]) || len(row.Requests) != 1 || row.Browser.Status != http.StatusOK {
			t.Fatalf("wrong stock inputs for %s", row.ID)
		}
		delete(fields, row.ID)
		t.Run(row.ID, func(t *testing.T) {
			want := row.Browser.BodyBase64
			decoded := row.ID == "proxy-mixed-case"
			if len(row.Encoded) == 0 || len(want) == 0 || row.Browser.BodyLength != len(want) ||
				row.Browser.BodySHA256 != fmt.Sprintf("%x", sha256.Sum256(want)) || bytes.Equal(row.Encoded, want) == decoded {
				t.Fatal("empty, inconsistent or non-discriminating stock field observation")
			}
			reply, source := codingReply(io.NopCloser(bytes.NewReader(row.Encoded)), row.Fields[0])
			reply.Header["Content-Encoding"] = slices.Clone(row.Fields)
			body, err := DecodeResponseBody(reply, row.Requests[0].Method)
			if err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(body)
			closeErr := body.Close()
			if err != nil || !bytes.Equal(got, want) || closeErr != nil || source.closes.Load() != 1 {
				t.Fatalf("coding fields %q gave %x, stock %x, read %v, close %v, closes %d", row.Fields, got, want, err, closeErr, source.closes.Load())
			}
			if reply.Uncompressed != decoded || (!decoded && (body != source || !slices.Equal(reply.Header.Values("Content-Encoding"), row.Fields))) {
				t.Fatal("wrong decoder or lost passthrough fields")
			}
		})
	}
}

// In 51042604583 stock returned the complete payload in all eight cases.
// A byte-at-a-time source also forces boundaries inside headers and trailers.
func TestStockProviderGzipResponses(t *testing.T) {
	rows := codingObservations(t, "stock-gzip.json")
	wantCoding := map[string]string{
		"json-no-trailer": "gzip", "json-short-size": "x-gzip", "json-sync": "gzip",
		"json-multi": "gzip", "json-multi-short": "gzip", "json-padded": "gzip",
		"proxy-no-trailer": "gzip", "stream-sync": "x-gzip",
	}
	for _, row := range rows {
		coding, found := wantCoding[row.ID]
		if !found || !slices.Equal(row.Fields, []string{coding}) || len(row.Requests) != 1 {
			t.Fatalf("unexpected gzip case %q", row.ID)
		}
		delete(wantCoding, row.ID)
		t.Run(row.ID, func(t *testing.T) {
			want := row.Browser.BodyBase64
			if len(row.Encoded) == 0 || row.Browser.Status != http.StatusOK || len(want) == 0 ||
				row.Browser.BodyLength != len(want) || fmt.Sprintf("%x", sha256.Sum256(want)) != row.Browser.BodySHA256 {
				t.Fatalf("invalid stock %s capture", row.ID)
			}
			for _, input := range []io.Reader{bytes.NewReader(row.Encoded), iotest.OneByteReader(bytes.NewReader(row.Encoded))} {
				reply, source := codingReply(io.NopCloser(input), coding)
				body, err := DecodeResponseBody(reply, row.Requests[0].Method)
				if err != nil {
					t.Fatal(err)
				}
				got, readErr := io.ReadAll(body)
				closeErr := body.Close()
				if readErr != nil || closeErr != nil || !bytes.Equal(got, want) || source.closes.Load() != 1 {
					t.Fatalf("input %T: decoded %d bytes, stock %d, read %v, close %v, closes %d", input, len(got), len(want), readErr, closeErr, source.closes.Load())
				}
			}
		})
	}
	if len(wantCoding) != 0 {
		t.Fatalf("missing stock cases %v", wantCoding)
	}
}

// Defensive controls derived from the HTTP and gzip formats. A failed
// transport must remain visible even if it has delivered a whole JSON value.
func TestGzipPreservesTransportAndIntegrityFailures(t *testing.T) {
	var compressed bytes.Buffer
	writer := gzip.NewWriter(&compressed)
	if _, err := writer.Write([]byte(`{"ok":true}`)); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	raw := compressed.Bytes()
	for _, tc := range []struct {
		name  string
		input io.Reader
		want  error
	}{
		{"http-short", io.MultiReader(bytes.NewReader(raw[:len(raw)-8]), iotest.ErrReader(io.ErrUnexpectedEOF)), io.ErrUnexpectedEOF},
		{"interrupted", io.MultiReader(bytes.NewReader(raw[:len(raw)-4]), iotest.ErrReader(io.ErrClosedPipe)), io.ErrClosedPipe},
		{"bad-crc", bytes.NewReader(corruptGzipByte(raw, len(raw)-8)), gzip.ErrChecksum},
		{"bad-size", bytes.NewReader(corruptGzipByte(raw, len(raw)-1)), gzip.ErrChecksum},
		{"bad-magic", bytes.NewReader(corruptGzipByte(raw, 0)), gzip.ErrHeader},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reply, source := codingReply(io.NopCloser(tc.input), "gzip")
			body, err := DecodeResponseBody(reply, http.MethodGet)
			if err != nil {
				t.Fatal(err)
			}
			_, readErr := io.Copy(io.Discard, body)
			_ = body.Close()
			if !errors.Is(readErr, tc.want) || source.closes.Load() != 1 {
				t.Fatalf("lost transport or integrity failure: %v, want %v, closes %d", readErr, tc.want, source.closes.Load())
			}
		})
	}
}

func corruptGzipByte(src []byte, at int) []byte {
	out := bytes.Clone(src)
	out[at] ^= 1
	return out
}
