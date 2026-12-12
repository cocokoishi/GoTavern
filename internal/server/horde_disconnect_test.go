package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// Hold each provider reply until the browser disconnects. Seeing a check or
// result request with this exact ID proves that submission has completed.
// Seeing the POST alone does not: its response may not have supplied an ID.
func TestHordeImageDisconnectDuringProviderCall(t *testing.T) {
	const (
		submit = "POST /api/v2/generate/async"
		poll   = "GET /api/v2/generate/check/garden"
		result = "GET /api/v2/generate/status/garden"
		remove = "DELETE /api/v2/generate/status/garden"
	)
	for _, tc := range []struct {
		name, hold, fail string
		status           int
		calls            []string
	}{
		{"before ID", submit, "", 0, []string{submit}},
		{"during poll", poll, "", 0, []string{submit, poll, remove}},
		{"during result", result, "", 0, []string{submit, poll, result, remove}},
		{"provider error", "", "poll", 500, []string{submit, poll}},
		{"completed", "", "", 200, []string{submit, poll, result}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withFastHordePolling(t)
			reached := make(chan struct{})
			release := make(chan struct{})
			var mu sync.Mutex
			var once sync.Once
			var calls []string
			peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.Copy(io.Discard, r.Body)
				call := r.Method + " " + r.URL.RequestURI()
				mu.Lock()
				calls = append(calls, call)
				mu.Unlock()
				if call == tc.hold {
					once.Do(func() { close(reached) })
					select {
					case <-r.Context().Done():
					case <-release:
					}
					return
				}
				w.Header().Set("Content-Type", "application/json")
				switch call {
				case submit:
					_, _ = io.WriteString(w, `{"id":"garden"}`)
				case poll:
					if tc.fail == "poll" {
						w.WriteHeader(http.StatusServiceUnavailable)
						return
					}
					_, _ = io.WriteString(w, `{"done":true}`)
				case result:
					_, _ = io.WriteString(w, `{"generations":[{"img":"garden-image"}]}`)
				case remove:
					_, _ = io.WriteString(w, `{}`)
				default:
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer peer.Close()
			defer close(release)
			t.Setenv("GOTAVERN_HORDE_API_URL", peer.URL)
			root := t.TempDir()
			handler := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: root, DataRoot: root, DisableCSRF: true})
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			req := httptest.NewRequest(http.MethodPost, "/api/horde/generate-image", strings.NewReader(`{"prompt":"a tree"}`)).WithContext(ctx)
			req.Header.Set("Content-Type", "application/json")
			response := httptest.NewRecorder()
			done := make(chan struct{})
			go func() { defer close(done); handler.ServeHTTP(response, req) }()
			if tc.hold != "" {
				select {
				case <-reached:
					cancel()
				case <-done:
					t.Fatal("handler returned before provider barrier")
				case <-time.After(5 * time.Second):
					t.Fatal("provider call did not reach barrier")
				}
			}
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("handler did not return")
			}
			mu.Lock()
			defer mu.Unlock()
			if !slices.Equal(calls, tc.calls) {
				t.Fatalf("provider calls %q, want %q", calls, tc.calls)
			}
			if tc.hold == "" && response.Code != tc.status {
				t.Fatalf("status %d, want %d", response.Code, tc.status)
			}
			if tc.status == http.StatusOK && response.Body.String() != "garden-image" {
				t.Fatalf("image=%q", response.Body.String())
			}
		})
	}
}
