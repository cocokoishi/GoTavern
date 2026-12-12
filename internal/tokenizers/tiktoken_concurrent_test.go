package tokenizers

import "testing"

// Keep all first requests cold. Even when the race detector is not enabled, an
// encoding loaded twice exposes the unprotected check/load/store transaction.
func TestTiktokenConcurrentFirstUse(t *testing.T) {
	set, err := OpenTiktokenSet(tiktokenDataPath)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{"gpt2", "cl100k_base", "o200k_base", "gpt2", "cl100k_base", "o200k_base"}
	type result struct {
		name  string
		table *Tiktoken
		err   error
	}
	start := make(chan struct{})
	results := make(chan result, len(names))
	for _, name := range names {
		go func() {
			<-start
			table, err := set.Encoding(name)
			results <- result{name, table, err}
		}()
	}
	close(start)
	seen := map[string]*Tiktoken{}
	for range names {
		r := <-results
		if r.err != nil || r.table == nil {
			t.Errorf("load %s: table nil=%t err=%v", r.name, r.table == nil, r.err)
			continue
		}
		if first, ok := seen[r.name]; ok && first != r.table {
			t.Errorf("loaded %s twice on concurrent first use", r.name)
		}
		seen[r.name] = r.table
	}
	if len(seen) != 3 {
		t.Errorf("loaded %d distinct tables, want 3", len(seen))
	}
}
