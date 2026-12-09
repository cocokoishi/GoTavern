package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type statsExtensionObservation struct {
	ExtensionsDiscoveryStatus, ReadStatus, UpdateStatus, RecreateStatus, RecreatedReadStatus int
	UpdatedEntry                                                                             map[string]int
	RefreshedTimestamp, RecreatedRetainsOldStats                                             bool
}

func TestOrdinaryStatisticsStillWorkWithExtensionsDisabled(t *testing.T) {
	for version, commit := range map[string]string{"1.19.0": "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "1.19.1": "82b64a45c34facbc98ff4b9f33c067d3ccab6a17"} {
		t.Run(version, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", version, "stats-disabled-extensions.json"))
			if err != nil {
				t.Fatal(err)
			}
			var f struct {
				Baseline     struct{ Version, Commit string }
				Observations statsExtensionObservation
			}
			if err := json.Unmarshal(raw, &f); err != nil || f.Baseline.Version != version || f.Baseline.Commit != commit {
				t.Fatalf("wrong fixture provenance: %v", err)
			}
			assertStatisticsWorkWithExtensionsDisabled(t, f.Observations)
		})
	}
}

func assertStatisticsWorkWithExtensionsDisabled(t *testing.T, stock statsExtensionObservation) {
	root := t.TempDir()
	user := filepath.Join(root, "default-user")
	for _, directory := range []string{"chats", "characters"} {
		if err := os.MkdirAll(filepath.Join(user, directory), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	off := false
	h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: root, DataRoot: root, DisableCSRF: true, ExtensionsEnabled: &off})
	request := func(method, route, body string) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest(method, route, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		h.ServeHTTP(w, r)
		return w
	}
	if w := request(http.MethodGet, "/api/extensions/discover", ""); w.Code != stock.ExtensionsDiscoveryStatus {
		t.Errorf("extensions enabled accidentally: %d", w.Code)
	}
	if w := request(http.MethodPost, "/api/stats/get", "{}"); w.Code != stock.ReadStatus || w.Body.String() != "{}" {
		t.Errorf("read empty stats: %d %q", w.Code, w.Body.String())
	}
	const input = `{"Tea Room":{"total_gen_time":42}}`
	if w := request(http.MethodPost, "/api/stats/update", input); w.Code != stock.UpdateStatus || w.Body.String() != "OK" {
		t.Errorf("save stats: %d %q", w.Code, w.Body.String())
	}
	w := request(http.MethodPost, "/api/stats/get", "{}")
	if w.Code != stock.ReadStatus {
		t.Errorf("read saved stats: %d", w.Code)
	} else {
		var got struct {
			Timestamp int64          `json:"timestamp"`
			Entry     map[string]int `json:"Tea Room"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || (got.Timestamp > 0) != stock.RefreshedTimestamp || got.Entry["total_gen_time"] != stock.UpdatedEntry["total_gen_time"] {
			t.Errorf("saved stats changed: %q (%v)", w.Body.String(), err)
		}
	}
	if w := request(http.MethodPost, "/api/stats/recreate", "{}"); w.Code != stock.RecreateStatus || w.Body.String() != "OK" {
		t.Errorf("rebuild stats: %d %q", w.Code, w.Body.String())
	}
	w = request(http.MethodPost, "/api/stats/get", "{}")
	if w.Code != stock.RecreatedReadStatus || !json.Valid(w.Body.Bytes()) || strings.Contains(w.Body.String(), "Tea Room") != stock.RecreatedRetainsOldStats {
		t.Errorf("stats should be recomputed from an empty chat directory: %d %q", w.Code, w.Body.String())
	}
}
