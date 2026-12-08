package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

func TestLocalTiktokenHandlersMatchActiveCapture(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", upstream.SillyTavernVersion, "local-tiktoken.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Baseline struct{ Version, Commit string }
		Cases    []struct {
			Name, Route, Model string
			Body, Reply        json.RawMessage
		}
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.Baseline.Version != upstream.SillyTavernVersion || fixture.Baseline.Commit != upstream.SillyTavernCommit {
		t.Fatal("wrong upstream fixture")
	}
	handler := tokenizerRouteHandler(t)
	required := map[string]string{}
	for _, name := range []string{"empty", "ascii", "mixed", "combining", "layout"} {
		required[name+" encode"] = "/gpt2/encode"
		required[name+" decode"] = "/gpt2/decode"
	}
	for _, name := range []string{"empty", "user", "multiple"} {
		required[name+" chat count"] = "/openai/count"
	}
	for _, tc := range fixture.Cases {
		route, ok := required[tc.Name]
		if !ok || route != tc.Route {
			t.Fatalf("unexpected case %s %s", tc.Name, tc.Route)
		}
		delete(required, tc.Name)
		t.Run(tc.Name, func(t *testing.T) {
			url := "/api/tokenizers" + route
			if route == "/openai/count" {
				if tc.Model != "gpt-3.5-turbo" {
					t.Fatal("unexpected count model")
				}
				url += "?model=gpt-3.5-turbo"
			} else if tc.Model != "" {
				t.Fatal("unexpected GPT-2 model override")
			}
			req := httptest.NewRequest(http.MethodPost, url, bytes.NewReader(tc.Body))
			req.Header.Set("Content-Type", "application/json")
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != 200 || !tokenizerSameJSON(t, res.Body.Bytes(), tc.Reply) {
				t.Fatalf("got %d %s; want captured %s", res.Code, res.Body.Bytes(), tc.Reply)
			}
		})
	}
	if len(required) != 0 {
		t.Fatalf("missing cases: %v", required)
	}
}
