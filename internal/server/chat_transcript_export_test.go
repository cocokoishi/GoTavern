package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestStockChatTranscriptExportFromCopiedJSONL(t *testing.T) {
	for version, pin := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			var f struct {
				Baseline               struct{ Version, Commit string }
				Name, File, SourceText string
				Steps                  []struct {
					Body   json.RawMessage
					Status int
					Reply  map[string]string
				}
			}
			b, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "chat-transcript-export.json"))
			if err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(b, &f); err != nil {
				t.Fatal(err)
			}
			if f.Baseline.Version != version || f.Baseline.Commit != pin || f.Name != "Garden Guide" || f.File != "Evening chat.jsonl" || len(f.Steps) != 3 {
				t.Fatal("unexpected inventory")
			}
			env := newCharactersOracleEnv(t, "chat-transcript-reopen")
			dir := filepath.Join(env.Directories["chats"], f.Name)
			if err = os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			src := filepath.Join(dir, f.File)
			if err = os.WriteFile(src, []byte(f.SourceText), 0600); err != nil {
				t.Fatal(err)
			}
			for i, s := range f.Steps {
				var body struct {
					Format, File string
					Avatar       string `json:"avatar_url"`
				}
				if err = json.Unmarshal(s.Body, &body); err != nil {
					t.Fatal(err)
				}
				if body.Format != []string{"txt", "jsonl", "txt"}[i] || body.File != f.File || body.Avatar != f.Name+".png" || s.Status != 200 {
					t.Fatal("unexpected export scenario")
				}
				if i == 2 {
					env.Handler, env.Cookie, env.Token = a19PinAuthenticatedHandler(t, env.DataRoot)
				}
				w := env.serve(t, "POST", "/api/chats/export", "application/json", string(s.Body))
				if w.Code != s.Status {
					t.Fatalf("export %s: %d %s", body.Format, w.Code, w.Body.String())
				}
				var reply map[string]string
				if err = json.Unmarshal(w.Body.Bytes(), &reply); err != nil || !reflect.DeepEqual(reply, s.Reply) {
					t.Fatalf("export %s: got %v, want %v (%v)", body.Format, reply, s.Reply, err)
				}
				data, err := os.ReadFile(src)
				if err != nil || !bytes.Equal(data, []byte(f.SourceText)) {
					t.Fatalf("export edited original file: %v", err)
				}
			}
		})
	}
}
