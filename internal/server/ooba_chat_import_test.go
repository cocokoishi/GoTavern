package server

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Real stock 1.19.1 POST /api/chats/import, multipart file field "avatar".
// Each side of each data_visible pair is conditionally appended on JS truthiness.
// The fixture contains ordinary strings and partial turns as well as accepted
// synthetic JSON values: only the independently generated ISO clocks vary.
func TestOobaChatImportPreservesTruthyMessageValues(t *testing.T) {
	root := filepath.Join("..", "..", "tests", "oracle")
	input, err := os.ReadFile(filepath.Join("testdata", "sillytavern-1.19.1-ooba-chat-input.json"))
	if err != nil {
		t.Fatal(err)
	}
	want, err := os.ReadFile(filepath.Join(root, "sillytavern-1.19.1-ooba-chat-import-without-clock.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	actual, ok := pinnedImportJSON("Alice", "Tea Archive", input)
	if !ok || len(actual) != 1 {
		t.Fatalf("accepted=%v; expected one imported chat, got %d", ok, len(actual))
	}
	rows := strings.Split(actual[0], "\n")
	if len(rows) != 9 {
		t.Fatalf("got %d rows, want header and 8 messages", len(rows))
	}
	clock := regexp.MustCompile(`,"send_date":"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z"`)
	for i := 1; i < len(rows); i++ {
		if len(clock.FindAllStringIndex(rows[i], -1)) != 1 {
			t.Fatalf("row %d lacks its single ISO clock: %s", i, rows[i])
		}
		rows[i] = clock.ReplaceAllString(rows[i], "")
	}
	if got := strings.Join(rows, "\n"); got != string(want) {
		t.Fatalf("Ooba persisted rows differ from stock\n got: %s\nwant: %s", got, want)
	}
}
