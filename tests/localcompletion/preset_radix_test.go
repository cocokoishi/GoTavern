package localcompletion_test

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/cocokoishi/gotavern/internal/outbound"
	"github.com/cocokoishi/gotavern/internal/server"
)

// Compare the request received by a non-forwarding, credential-free HTTP peer,
// not the YAML decoder alone. Expected types/values were observed through the
// stock 1.19.1 custom /generate handler (82b64a45).
func TestCustomProviderYAMLSamplerOverrides(t *testing.T) {
	if outbound.TransportMode() != "production" {
		t.Fatal("test requires the production HTTP client")
	}
	const reply = `{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`
	data := t.TempDir()
	if err := os.MkdirAll(filepath.Join(data, "default-user", "backups"), 0755); err != nil {
		t.Fatal(err)
	}
	handler := server.NewHTTPHandlerWithOptions(server.HTTPHandlerOptions{InstallRoot: data, DataRoot: data, DisableCSRF: true})
	for _, tc := range []struct{ name, yamlBody, want string }{
		{"radix", "seed: 0x2a\nmax_tokens: 0o100\nchat_template_kwargs:\n  enable_thinking: false\n  strength: 0x10", `{"seed":42,"max_tokens":64,"chat_template_kwargs":{"enable_thinking":false,"strength":16}}`},
		{"quoted", "seed: '0x2a'\nmax_tokens: \"0o100\"\nchat_template_kwargs:\n  strength: !!str 0x10", `{"seed":"0x2a","max_tokens":"0o100","chat_template_kwargs":{"strength":"0x10"}}`},
		{"decimal", "seed: 010\nmax_tokens: 64\nchat_template_kwargs:\n  strength: 0.125", `{"seed":10,"max_tokens":64,"chat_template_kwargs":{"strength":0.125}}`},
		{"large", "seed: 0x20000000000001\nmax_tokens: 0o100\nchat_template_kwargs:\n  strength: 0x10000000000000000", `{"seed":9007199254740992,"max_tokens":64,"chat_template_kwargs":{"strength":18446744073709552000}}`},
		{"literal", "seed: -0x2a\nmax_tokens: 0X10\nchat_template_kwargs:\n  a: 0x1_0\n  b: 0b10\n  c: +0o10\n  d: 0o8", `{"seed":"-0x2a","max_tokens":"0X10","chat_template_kwargs":{"a":"0x1_0","b":"0b10","c":"+0o10","d":"0o8"}}`},
		{"tagged", "seed: !!int -0x2a\nmax_tokens: !!int \"0x2a\"\nchat_template_kwargs:\n  a: !!float 0x12\n  b: !!str 0x2a\n  c: !!int \"0b10\"\n  d: !!int 010", `{"seed":"-0x2a","max_tokens":42,"chat_template_kwargs":{"a":"0x12","b":"0x2a","c":"0b10","d":10}}`},
		{"nested", "seed: +0XfF\nmax_tokens: 0O10\nchat_template_kwargs:\n  items: [0xFf, 0xb_e, 0x1p3, 0o17, true, false]", `{"seed":"+0XfF","max_tokens":"0O10","chat_template_kwargs":{"items":[255,"0xb_e","0x1p3",15,true,false]}}`},
		{"decimal_literals", "seed: 1_000\nmax_tokens: 2_048\nchat_template_kwargs:\n  items: [1_.5, 1.2_5, 1e1_0, -1_2, 1.25, +10]", `{"seed":"1_000","max_tokens":"2_048","chat_template_kwargs":{"items":["1_.5","1.2_5","1e1_0","-1_2",1.25,10]}}`},
		{"nonfinite", "seed: .inf\nmax_tokens: -.Inf\nchat_template_kwargs:\n  items: [.nan, .NaN, .NAN, +.INF, '.nan', .iNF, +.nan, 1e999]", `{"seed":null,"max_tokens":null,"chat_template_kwargs":{"items":[null,null,null,null,".nan",".iNF","+.nan",null]}}`},
		{"explicit_float", "seed: !!float '1_000'\nmax_tokens: !!float 12\nchat_template_kwargs:\n  items: [!!float .NaN, !!float '.Inf', !!float .iNF, !!float 1.25, !!float 1e2, !!float '010', !!int 1_000, !!str .nan, !!float 0x2a]", `{"seed":"1_000","max_tokens":"12","chat_template_kwargs":{"items":[null,null,".iNF",1.25,100,"010","1_000",".nan","0x2a"]}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			seen := make(chan []byte, 1)
			peer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/v1/chat/completions" {
					t.Errorf("unexpected provider request %s %s", r.Method, r.URL)
					http.Error(w, "not a fixture request", 400)
					return
				}
				body, err := io.ReadAll(r.Body)
				if err != nil {
					t.Error(err)
					return
				}
				seen <- body
				w.Header().Set("Content-Type", "application/json")
				io.WriteString(w, reply)
			}))
			defer peer.Close()
			if err := outbound.ConfigureRequestProxy(true, peer.URL, nil); err != nil {
				t.Fatal(err)
			}
			defer outbound.ConfigureRequestProxy(false, "", nil)
			input, err := json.Marshal(map[string]any{"chat_completion_source": "custom", "custom_url": peer.URL + "/v1", "model": "fixture", "messages": []map[string]string{{"role": "user", "content": "hello"}}, "seed": 7, "max_tokens": 8, "custom_include_body": tc.yamlBody})
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/api/backends/chat-completions/generate", bytes.NewReader(input))
			req.Header.Set("Content-Type", "application/json")
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusOK || !sameJSON(t, res.Body.Bytes(), []byte(reply)) {
				t.Fatalf("frontend: %d %s", res.Code, res.Body.Bytes())
			}
			select {
			case raw := <-seen:
				var got, want map[string]json.RawMessage
				if err := json.Unmarshal(raw, &got); err != nil {
					t.Fatal(err)
				}
				if err := json.Unmarshal([]byte(tc.want), &want); err != nil {
					t.Fatal(err)
				}
				for key, v := range want {
					// Comparing raw JSON here also catches numeric precision loss or
					// accidentally serializing a quoted preset number as a number.
					if !bytes.Equal(got[key], v) {
						t.Errorf("%s: got %s, stock sends %s", key, got[key], v)
					}
				}
			default:
				t.Fatal("no request reached the synthetic provider")
			}
		})
	}
}
