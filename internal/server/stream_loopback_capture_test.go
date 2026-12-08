package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/cocokoishi/gotavern/internal/outbound"
	"github.com/cocokoishi/gotavern/upstream"
)

// The only reachable provider is our synthetic httptest.Server. Both legs of
// the test use this explicit transport (no proxy, redirects, DNS or live keys).
func onlyStreamPeer(t *testing.T, base string) *http.Client {
	t.Helper()
	u, err := url.Parse(base)
	if err != nil || u.Hostname() != "127.0.0.1" {
		t.Fatalf("non-loopback fixture: %q", base)
	}
	tr := &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		if network != "tcp" || addr != u.Host {
			return nil, fmt.Errorf("non-fixture address refused: %s", addr)
		}
		return (&net.Dialer{}).DialContext(ctx, "tcp4", u.Host)
	}}
	t.Cleanup(tr.CloseIdleConnections)
	return &http.Client{Transport: tr, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func TestChatStreamCleanEndAndUserStopMatchActiveLocalPeer(t *testing.T) {
	var f struct {
		Baseline    struct{ Version, Commit string }
		First, Tail string
		Cases       []struct {
			Name, Bytes    string
			Status         int
			ProviderClosed bool
		}
	}
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", upstream.SillyTavernVersion, "loopback-sse.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if f.Baseline.Version != upstream.SillyTavernVersion || f.Baseline.Commit != upstream.SillyTavernCommit || len(f.Cases) != 2 || f.Cases[0].Name != "clean-end" || f.Cases[1].Name != "user-stop" {
		t.Fatal("wrong or incomplete capture")
	}
	for _, tc := range f.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			release := make(chan struct{})
			disconnected := make(chan struct{})
			peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				defer close(disconnected)
				w.Header().Set("Content-Type", "text/event-stream")
				cut := strings.Index(f.First, "猫") + 1
				io.WriteString(w, f.First[:cut])
				w.(http.Flusher).Flush()
				io.WriteString(w, f.First[cut:])
				w.(http.Flusher).Flush()
				select {
				case <-release:
					io.WriteString(w, f.Tail)
				case <-r.Context().Done():
				}
			}))
			defer peer.Close()
			up := onlyStreamPeer(t, peer.URL)
			relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, peer.URL, nil)
				if err != nil {
					t.Error(err)
					return
				}
				res, err := up.Do(req)
				if err != nil {
					t.Error(err)
					return
				}
				forwardPinnedChatCompletionStream(w, r, &outbound.Response{Status: res.StatusCode, Stream: res.Body})
			}))
			defer relay.Close()
			client := onlyStreamPeer(t, relay.URL)
			ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
			defer cancel()
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, relay.URL, nil)
			if err != nil {
				t.Fatal(err)
			}
			res, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			first := make([]byte, len(f.First))
			if _, err := io.ReadFull(res.Body, first); err != nil {
				t.Fatal(err)
			}
			body := string(first)
			if tc.Name == "clean-end" {
				close(release)
				tail, err := io.ReadAll(res.Body)
				if err != nil {
					t.Fatal(err)
				}
				body += string(tail)
			} else {
				cancel()
				res.Body.Close()
			}
			if res.StatusCode != tc.Status || body != tc.Bytes || !tc.ProviderClosed {
				t.Fatalf("status=%d streamed bytes=%q; wanted %d %q", res.StatusCode, body, tc.Status, tc.Bytes)
			}
			select {
			case <-disconnected:
			case <-time.After(2 * time.Second):
				t.Fatal("provider never observed completion/disconnect")
			}
		})
	}
}
