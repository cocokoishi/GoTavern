package server

import (
	"math"
	"strings"
	"testing"
)

func TestChatSizeMatchesStockNodeFormatting(t *testing.T) {
	// Captured through the exported formatBytes of the clean stock 1.19.1
	// checkout (82b64a45c34facbc98ff4b9f33c067d3ccab6a17).
	for _, tc := range []struct {
		size int64
		want string
	}{
		{0, "0B"}, {1, "1B"}, {1023, "1023B"}, {1024, "1KB"},
		{1151, "1.12KB"}, {1152, "1.13KB"}, {1153, "1.13KB"},
		{1408, "1.38KB"}, {1048575, "1024KB"}, {1048576, "1MB"},
		{1179648, "1.13MB"}, {1441792, "1.38MB"}, {1207959552, "1.13GB"},
		{-1152, "-1.13KB"}, {9007199254740991, "8PB"},
		{math.MaxInt64, "8192PB"}, {math.MinInt64, "-8192PB"},
	} {
		if got := formatBytes(tc.size); got != tc.want {
			t.Errorf("formatBytes(%d) = %q, want %q", tc.size, got, tc.want)
		}
	}
}

func TestChatSummaryPreservesStockSizeAtHalfCentBoundary(t *testing.T) {
	prefix, suffix := "{\"chat_metadata\":{}}\n{\"name\":\"Aya\",\"mes\":\"", "\"}\n"
	for _, tc := range []struct {
		size int
		want string
	}{
		{1151, "1.12KB"}, {1152, "1.13KB"}, {1153, "1.13KB"},
	} {
		body := prefix + strings.Repeat("x", tc.size-len(prefix)-len(suffix)) + suffix
		path := writeChatFile(t, t.TempDir(), "tea.jsonl", body)
		result, err := pinnedChatInfo(path, nil, true, nil)
		if err != nil {
			t.Fatal(err)
		}
		got, ok := nodeGet(result, "file_size").stringValue()
		if !ok || got != tc.want {
			t.Errorf("summary for %d-byte JSONL has size %q, want %q", tc.size, got, tc.want)
		}
	}
}
