package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStockCSSFractionalEditValidators(t *testing.T) {
	var f struct {
		Baseline struct{ Version, Commit string }
		Steps    []struct {
			Microseconds int64
			CSS          string
			Cases        []struct {
				Name, Body       string
				Request, Headers map[string]string
				Status           int
			}
		}
	}
	raw, err := os.ReadFile("../../tests/oracle/1.19.1/css-edit-validators.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &f); err != nil || f.Baseline.Version != "1.19.1" || f.Baseline.Commit != "82b64a45c34facbc98ff4b9f33c067d3ccab6a17" || len(f.Steps) != 3 {
		t.Fatal("bad stock observations", err)
	}
	for _, override := range []bool{false, true} {
		dir, route := "public/css", "/css/local-sample.css"
		if override {
			dir = "_css"
			route = "/css/user.css"
		}
		t.Run(route, func(t *testing.T) {
			install, data := t.TempDir(), t.TempDir()
			root := install
			if override {
				root = data
			}
			file := filepath.Join(root, dir, filepath.Base(route))
			if err := os.MkdirAll(filepath.Dir(file), 0755); err != nil {
				t.Fatal(err)
			}
			h := NewHTTPHandlerWithOptions(HTTPHandlerOptions{InstallRoot: install, DataRoot: data})
			for i, step := range f.Steps {
				if step.Microseconds != []int64{123250, 123750, 999750}[i] || len(step.Cases) != []int{3, 5, 5}[i] {
					t.Fatal("wrong edit sequence")
				}
				if err := os.WriteFile(file, []byte(step.CSS), 0600); err != nil {
					t.Fatal(err)
				}
				stamp := time.Unix(1700000000, 1000*step.Microseconds)
				if err := os.Chtimes(file, stamp, stamp); err != nil {
					t.Fatal(err)
				}
				for _, c := range step.Cases {
					r := httptest.NewRequest("GET", route, nil)
					for k, v := range c.Request {
						r.Header.Set(k, v)
					}
					w := httptest.NewRecorder()
					h.ServeHTTP(w, r)
					if w.Code != c.Status || w.Body.String() != c.Body {
						t.Fatalf("step %d %s: status=%d body=%q, want %d %q", i, c.Name, w.Code, w.Body.String(), c.Status, c.Body)
					}
					for _, k := range []string{"etag", "last-modified", "cache-control", "content-type", "content-length"} {
						if got := w.Header().Get(k); got != c.Headers[k] {
							t.Fatalf("step %d %s: %s = %q want %q", i, c.Name, k, got, c.Headers[k])
						}
					}
				}
			}
		})
	}
}
