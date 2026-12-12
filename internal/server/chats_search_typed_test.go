package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 1.19.1 chats.js:466-469 and 1009-1042 match String(mes || "") but return
// the original value for a short preview. Search the recorded Ooba import,
// not a data model that requires every message to have been a string.
func TestSearchTypedArchiveMessages(t *testing.T) {
	server := newMetadataCacheTestServer(t)
	input, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", "sillytavern-1.19.1-ooba-chat-import-without-clock.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	const header = `{"chat_metadata":{}}` + "\n"
	const blank = `{"name":"Reader"}` + "\n" + `{"name":"Reader","mes":null}` + "\n" + `{"name":"Reader","mes":false}` + "\n" + `{"name":"Reader","mes":0}` + "\n" + `{"name":"Reader","mes":""}`
	cases := []struct {
		name, doc, preview string
		yes, no            []string
	}{
		{"ooba", string(input), `["多","行"]`, []string{"", "春茶", "DÉJÀ", "7", "object", "true", "多,行", "多 行", "TRUE 多"}, []string{"0", "false", "卡片", "null", "undefined", "missingxyz"}},
		{"falsy", header + blank, `"[The message is empty]"`, []string{""}, []string{"0", "false", "null", "undefined", "empty"}},
		{"number", header + `{"name":"Reader","mes":12345}`, `12345`, []string{"", "12345"}, []string{"true"}},
		{"bool", header + `{"name":"Reader","mes":true}`, `true`, []string{"", "TRUE"}, []string{"false"}},
		{"object", header + `{"name":"Reader","mes":{"text":"卡片"}}`, `{"text":"卡片"}`, []string{"", "object"}, []string{"卡片"}},
		{"array", header + `{"name":"Reader","mes":["first",null,"last"]}`, `["first",null,"last"]`, []string{"", "first,,last", "first last"}, []string{"null", "first,null,last"}},
		{"empty array", header + `{"name":"Reader","mes":[]}`, `[]`, []string{""}, []string{"null", "empty"}},
		{"string", header + `{"name":"Reader","mes":"Café 🌸"}`, `"Café 🌸"`, []string{"", "CAFÉ", "🌸"}, []string{"object"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			avatar := tc.name + ".png"
			path := server.writeUserFile(t, "chats", filepath.Join(tc.name, "river.jsonl"), tc.doc)
			check := func(term string, hit bool) {
				t.Helper()
				res := server.request(t, http.MethodPost, "/api/chats/search", map[string]string{"avatar_url": avatar, "query": term})
				var rows []struct {
					Preview json.RawMessage `json:"preview_message"`
				}
				if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &rows) != nil || rows == nil {
					t.Fatalf("query %q: %d %s", term, res.Code, res.Body.String())
				}
				if !hit {
					if len(rows) != 0 {
						t.Errorf("phantom result for %q: %s", term, res.Body.String())
					}
					return
				}
				if len(rows) != 1 || string(rows[0].Preview) != tc.preview {
					t.Errorf("query %q expected %s, got %s", term, tc.preview, res.Body.String())
				}
			}
			for _, term := range tc.yes {
				check(term, true)
			}
			for _, term := range tc.no {
				check(term, false)
			}
			if got, err := os.ReadFile(path); err != nil || string(got) != tc.doc {
				t.Fatalf("search changed the archive: %v", err)
			}
		})
	}
}

// The stock preview uses .substring only if .length exceeds 400. A long
// non-string value cannot be truncated that way. Unmatched chats skip preview.
func TestSearchTypedPreviewLength(t *testing.T) {
	server := newMetadataCacheTestServer(t)
	array := func(n int) string { return "[" + strings.Repeat(`"x",`, n-1) + `"x"]` }
	for _, tc := range []struct {
		name, mes string
		status    int
	}{
		{"at-limit", array(400), 200}, {"past-limit", array(401), 500}, {"object", `{"length":401}`, 500},
	} {
		path := server.writeUserFile(t, "chats", filepath.Join(tc.name, "river.jsonl"), "{}\n"+`{"name":"Reader","mes":`+tc.mes+"}")
		before, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		for _, term := range []string{"", "river", "ignore-me"} {
			res := server.request(t, http.MethodPost, "/api/chats/search", map[string]string{"avatar_url": tc.name + ".png", "query": term})
			want := tc.status
			if term == "ignore-me" {
				want = 200
			}
			if res.Code != want {
				t.Errorf("%s %q: status %d want %d", tc.name, term, res.Code, want)
				continue
			}
			if want == 500 {
				var obj map[string]string
				if json.Unmarshal(res.Body.Bytes(), &obj) != nil || obj["error"] != "Search failed" {
					t.Errorf("unexpected failure: %s", res.Body.String())
				}
			} else if term == "ignore-me" && strings.TrimSpace(res.Body.String()) != "[]" {
				t.Errorf("unexpected match: %s", res.Body.String())
			} else if term != "ignore-me" && !strings.Contains(res.Body.String(), `"preview_message":`+tc.mes) {
				t.Errorf("lost 400-element preview")
			}
		}
		if after, err := os.ReadFile(path); err != nil || string(after) != string(before) {
			t.Fatal("search changed file", err)
		}
	}
}
