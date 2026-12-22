package e2e

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

// TestStockTranslationPeers replays the ordered stock capture from real node-fetch
// against the packaged server. Requests use authenticated product routes throughout.
func TestStockTranslationPeers(t *testing.T) {
	requireProductionTransport(t)
	var stock struct {
		Baseline struct{ Version, Commit string }
		Rows     []struct {
			ID, Route, Reply string
			Input            json.RawMessage
			Status           int
			Response         struct {
				Status   int
				Headers  map[string]string
				BodyText string
			}
			Calls []struct {
				Method, Target, Body, BodySHA256 string
				BodyLength                       int
				Headers                          []struct{ Name, Value string }
			}
		}
	}
	raw, err := os.ReadFile(filepath.Join(moduleRoot(t), "tests/compat/translation/stock.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &stock); err != nil {
		t.Fatal(err)
	}
	order := strings.Fields(`
		libre-without-key libre-key libre-array-text libre-typed-target
		deeplx-traditional deeplx-array-text deeplx-typed-target
		onering-reserved onering-replace-query
		lingva-escaped lingva-ok-json lingva-error-json lingva-error-text
		yandex-chunks yandex-string yandex-noniterable yandex-empty yandex-typed-target yandex-null-join
	`)
	if stock.Baseline.Commit != upstream.SillyTavernCommit || stock.Baseline.Version != upstream.SillyTavernVersion || len(stock.Rows) != len(order) {
		t.Fatal("incomplete or foreign stock translation observation")
	}

	type request struct {
		method, target, body string
		headers              http.Header
	}
	var mu sync.Mutex
	var calls []request
	var status int
	var reply string
	peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
		}
		if r.Host != fmt.Sprint(r.Context().Value(http.LocalAddrContextKey)) {
			t.Errorf("request host %q does not match this listener", r.Host)
		}
		headers := r.Header.Clone()
		headers.Set("Host", "<translation-peer>")
		mu.Lock()
		defer mu.Unlock()
		calls = append(calls, request{r.Method, r.RequestURI, string(body), headers})
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, reply)
	}))
	defer peer.Close()
	server := bootServer(t, map[string]string{"GOTAVERN_YANDEX_TRANSLATE_URL": peer.URL + "/api/v1/tr.json/translate"})
	defer server.stop()
	client := openSession(t, server.origin)
	writeSecret(t, client, "libre_url", peer.URL+"/translate?lang=server%2Fone")
	writeSecret(t, client, "deeplx_url", peer.URL+"/translate")
	writeSecret(t, client, "oneringtranslator_url", peer.URL+"/translate")
	writeSecret(t, client, "lingva_url", peer.URL+"/api/v1")

	// The pinned Yandex handler makes a new UUIDv4 for each request. Validate
	// version, variant, spelling and uniqueness before substituting its value.
	ucid := regexp.MustCompile(`[?]ucid=([0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15})&`)
	seen := make(map[string]bool)
	for i, row := range stock.Rows {
		wantCount := 1
		if row.ID == "yandex-noniterable" {
			wantCount = 0
		}
		if row.ID != order[i] || !strings.HasPrefix(row.ID, row.Route+"-") || len(row.Calls) != wantCount || len(row.Response.Headers) == 0 {
			t.Fatalf("incomplete stock translation at step %d (%s)", i, row.ID)
		}
		t.Run(row.ID, func(t *testing.T) {
			switch row.ID {
			case "libre-key":
				writeSecret(t, client, "libre", "synthetic-libre-key")
			case "onering-replace-query":
				writeSecret(t, client, "oneringtranslator_url", peer.URL+"/translate?text=old&other=discard#fragment")
			}
			mu.Lock()
			status, reply = row.Status, row.Reply
			mu.Unlock()
			code, headers, body := client.postJSON(t, "/api/translate/"+row.Route, string(row.Input))
			if code != row.Response.Status || body != row.Response.BodyText {
				t.Errorf("translation response = %d %q, stock = %d %q", code, body, row.Response.Status, row.Response.BodyText)
			}
			for name, value := range row.Response.Headers {
				if got := headers.Values(name); len(got) != 1 || got[0] != value {
					t.Errorf("response header %s = %q, stock = %q", name, got, value)
				}
			}
			mu.Lock()
			received := calls
			calls = nil
			mu.Unlock()
			if len(received) != wantCount {
				t.Fatalf("provider received %d requests, stock = %d", len(received), wantCount)
			}
			if wantCount == 0 {
				return
			}
			got, want := received[0], row.Calls[0]
			if row.Route == "yandex" {
				match := ucid.FindStringSubmatch(got.target)
				if match == nil || seen[match[1]] {
					t.Fatalf("missing, invalid or reused ucid in %s", got.target)
				}
				seen[match[1]] = true
				got.target = strings.Replace(got.target, match[1], "<uuid>", 1)
			}
			if got.method != want.Method || got.target != want.Target {
				t.Errorf("provider target = %s %s, stock = %s %s", got.method, got.target, want.Method, want.Target)
			}
			if got.body != want.Body || len(got.body) != want.BodyLength || fmt.Sprintf("%x", sha256.Sum256([]byte(got.body))) != want.BodySHA256 {
				t.Errorf("translation body = %q, stock = %q", got.body, want.Body)
			}
			fields := make(http.Header)
			for _, field := range want.Headers {
				fields.Add(field.Name, field.Value)
			}
			if !reflect.DeepEqual(got.headers, fields) {
				t.Errorf("translation headers = %v, stock = %v", got.headers, fields)
			}
		})
	}
}
