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
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

// TestStockDeepLFormality exercises the production binary. The independent
// stock capture includes the complete form, HTTP fields and selected peer.
func TestStockDeepLFormality(t *testing.T) {
	requireProductionTransport(t)
	var stock struct {
		Baseline struct{ Version, Commit string }
		Inputs   []struct {
			ID, ReplaceAfterBoot string
			Value                json.RawMessage
			Override             *string
			Langs                []json.RawMessage
		}
		Rows []struct {
			ID       string
			Input    json.RawMessage
			Response struct {
				Status     int
				Type, Body string
			}
			Calls []struct {
				Endpoint, Method, Target, Body, BodySHA256 string
				BodyLength                                 int
				Headers                                    []struct{ Name, Value string }
			}
		}
	}
	raw, err := os.ReadFile(filepath.Join(moduleRoot(t), "tests/compat/deepl/stock.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &stock); err != nil {
		t.Fatal(err)
	}
	if stock.Baseline.Commit != upstream.SillyTavernCommit || stock.Baseline.Version != upstream.SillyTavernVersion ||
		len(stock.Inputs) != 7 || len(stock.Rows) != 24 {
		t.Fatal("incomplete or foreign stock DeepL observation")
	}
	if os.Getenv(binaryEnv) == "" {
		t.Setenv(binaryEnv, resolveBinary(t, t.TempDir()))
	}
	const key = "SILLYTAVERN_DEEPL_FORMALITY"
	t.Setenv(key, "")
	if err := os.Unsetenv(key); err != nil {
		t.Fatal(err)
	}
	type request struct {
		endpoint, method, target, body string
		headers                        http.Header
	}
	calls := make(chan request, len(stock.Rows)+1)
	peer := func(name string) string {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			b, err := io.ReadAll(r.Body)
			if err != nil {
				t.Error(err)
			}
			if r.Host != fmt.Sprint(r.Context().Value(http.LocalAddrContextKey)) {
				t.Errorf("request host %q does not match this listener", r.Host)
			}
			headers := r.Header.Clone()
			headers.Set("Host", "<"+name+"-peer>")
			calls <- request{name, r.Method, r.RequestURI, string(b), headers}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"translations":[{"text":"Translation · 葡萄茶"}]}`)
		}))
		t.Cleanup(srv.Close)
		return srv.URL + "/v2/translate"
	}
	free, pro := peer("free"), peer("pro")
	index := 0
	for _, spec := range stock.Inputs {
		tree := t.TempDir()
		config := filepath.Join(tree, "custom.yaml")
		writeConfig := func(value json.RawMessage) {
			t.Helper()
			content := "enableUserAccounts: false\nskipContentCheck: true\nenableServerPlugins: false\n"
			if value != nil {
				content += "deepl:\n  formality: " + string(value) + "\n"
			}
			if err := os.WriteFile(config, []byte(content), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		writeConfig(spec.Value)
		env := map[string]string{"GOTAVERN_DEEPL_FREE_URL": free, "GOTAVERN_DEEPL_PRO_URL": pro}
		if spec.Override != nil {
			env[key] = *spec.Override
		}
		visit := func(id string, restart bool) {
			t.Helper()
			server := bootServerCommand(t, tree, tree, env, []string{"--configPath", config, "--dataRoot", filepath.Join(tree, "data")})
			defer server.stop()
			client := openSession(t, server.origin)
			if !restart {
				writeSecret(t, client, "deepl", "synthetic-translation-key")
			}
			if !restart && spec.ReplaceAfterBoot != "" {
				value, err := json.Marshal(spec.ReplaceAfterBoot)
				if err != nil {
					t.Fatal(err)
				}
				writeConfig(value)
			}
			for i := range spec.Langs {
				if index >= len(stock.Rows) {
					t.Fatal("missing stock row")
				}
				row := stock.Rows[index]
				index++
				if row.ID != fmt.Sprintf("%s-%d", id, i) || len(row.Calls) != 1 || len(row.Calls[0].Headers) != 8 {
					t.Fatalf("missing stock form or headers at step %d", index)
				}
				t.Run(row.ID, func(t *testing.T) {
					status, header, body := client.postJSON(t, "/api/translate/deepl", string(row.Input))
					if status != row.Response.Status || body != row.Response.Body || header.Get("Content-Type") != row.Response.Type {
						t.Errorf("DeepL response = %d %q %q, stock = %+v", status, header.Get("Content-Type"), body, row.Response)
					}
					if len(calls) != 1 {
						t.Fatalf("provider received %d calls, expected exactly one", len(calls))
					}
					got, want := <-calls, row.Calls[0]
					if got.endpoint != want.Endpoint || got.method != want.Method || got.target != want.Target {
						t.Errorf("provider received %s %s %s", got.endpoint, got.method, got.target)
					}
					if got.body != want.Body || len(got.body) != want.BodyLength || fmt.Sprintf("%x", sha256.Sum256([]byte(got.body))) != want.BodySHA256 {
						t.Errorf("DeepL form mismatch: got %q, stock %q", got.body, want.Body)
					}
					fields := make(http.Header)
					for _, field := range want.Headers {
						fields.Add(field.Name, field.Value)
					}
					if !reflect.DeepEqual(got.headers, fields) {
						t.Errorf("DeepL provider headers differ: got %v, stock %v", got.headers, fields)
					}
				})
			}
		}
		visit(spec.ID, false)
		if spec.ReplaceAfterBoot != "" {
			visit("restart", true)
		}
	}
	if index != len(stock.Rows) || len(calls) != 0 {
		t.Fatalf("replayed %d/%d stock forms, %d unexpected requests", index, len(stock.Rows), len(calls))
	}
}
