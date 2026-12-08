package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestOrdinaryBundledSentencePieceMatchesStock(t *testing.T) {
	h := tokenizerRouteHandler(t)
	requireExactTokenizerServer(t, h)
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			data, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "sentencepiece-ordinary.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline    struct{ Version, Commit string }
				ModelSHA256 string
				Cases       []struct {
					Text                            string
					Encode, Decode, Messages, Count json.RawMessage
				}
			}
			if err = json.Unmarshal(data, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != commit || f.ModelSHA256 != "9e556afd44213b6bd1be2b850ebbbd98f5481437a8021afaf58ee7fb1818d347" || len(f.Cases) != 3 {
				t.Fatal("unexpected baseline or case inventory")
			}
			for i, c := range f.Cases {
				if c.Text != []string{"春天来了。", "Café au lait", "Hello world!"}[i] {
					t.Fatal("unexpected input")
				}
				t.Run(c.Text, func(t *testing.T) {
					check := func(route string, query map[string]string, body, want []byte) []byte {
						t.Helper()
						r := postTokenizerRecorded(t, h, tokenizerRecordedCase{Name: route, Path: "/api/tokenizers/" + route, Query: query, Request: body})
						var a, b any
						if json.Unmarshal(r.Body.Bytes(), &a) != nil || json.Unmarshal(want, &b) != nil || !reflect.DeepEqual(a, b) {
							t.Fatalf("%s: got %s expected %s", route, r.Body.Bytes(), want)
						}
						return r.Body.Bytes()
					}
					body, _ := json.Marshal(map[string]string{"text": c.Text})
					got := check("llama/encode", nil, body, c.Encode)
					var e tokenizerEncodeBody
					if err := json.Unmarshal(got, &e); err != nil || len(e.IDs) == 0 || e.Count != len(e.IDs) {
						t.Fatal("missing exact token IDs")
					}
					body, _ = json.Marshal(map[string][]int{"ids": e.IDs})
					check("llama/decode", nil, body, c.Decode)
					check("openai/count", map[string]string{"model": "llama"}, c.Messages, c.Count)
				})
			}
		})
	}
}
