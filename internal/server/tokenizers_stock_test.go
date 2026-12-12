package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStockTiktokenFallback(t *testing.T) {
	root := t.TempDir()
	assets := filepath.Join(root, "src", "tokenizers")
	module := filepath.Join(root, "node_modules", "tiktoken")
	for _, dir := range []string{assets, filepath.Join(module, "encoders")} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	put := func(file string, data []byte) {
		t.Helper()
		if err := os.WriteFile(file, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	read := func(file string) []byte {
		t.Helper()
		data, err := os.ReadFile(filepath.Join("..", "..", "upstream", "tokenizers", "tiktoken", file))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	model := filepath.Join(module, "model_to_encoding.json")
	gpt2 := filepath.Join(module, "encoders", "gpt2.json")
	set := &tokenizerSet{assets: assets}
	if _, err := set.tiktoken(); err == nil {
		t.Fatal("accepted missing module")
	}
	// A valid but different map, or even a one-byte change to rank JSON, must not
	// cause fallback to accept data outside the embedded manifest.
	put(model, []byte(`{"gpt-4":"gpt2"}`))
	if _, err := set.tiktoken(); err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatalf("changed map: %v", err)
	}
	put(model, read("model_to_encoding.json"))
	ranks, err := set.tiktoken()
	if err != nil {
		t.Fatal(err)
	}
	put(gpt2, append(read("gpt2.json"), ' '))
	if _, err := ranks.Encoding("gpt2"); err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatalf("changed ranks: %v", err)
	}
	put(gpt2, read("gpt2.json"))
	table, err := ranks.Encoding("gpt2")
	if err != nil {
		t.Fatal(err)
	}
	text := "茶室 🐈"
	ids, err := table.Encode(text)
	if err != nil || len(ids) == 0 {
		t.Fatalf("encode: %v %v", ids, err)
	}
	if got, err := table.Decode(ids); err != nil || got != text {
		t.Fatalf("decode = %q, %v", got, err)
	}
	if _, err := os.Lstat(filepath.Join(assets, "tiktoken")); !os.IsNotExist(err) {
		t.Fatalf("stock tree changed: %v", err)
	}
	for _, dir := range []string{assets, filepath.Join(root, "tokenizers"), filepath.Join(root, "upstream", "tokenizers")} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		if dir == assets {
			if err := os.Mkdir(filepath.Join(dir, "tiktoken"), 0755); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := (&tokenizerSet{assets: dir}).tiktoken(); err == nil {
			t.Errorf("masked incomplete packaged or nonstock tree %s", dir)
		}
	}
}
