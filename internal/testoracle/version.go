// Package testoracle loads committed original-server observations for Go test binaries.
package testoracle

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
)

type HTTPObservation struct {
	Status  int
	Headers map[string]string
	Bytes   int
	SHA256  string
	Body    string
}

// VersionWire reports ordinary GET and HEAD responses captured directly from
// the active stock release, independently of GoTavern's version handler.
func VersionWire(t *testing.T, oracleDir string) (get, head HTTPObservation) {
	t.Helper()
	var tape struct {
		SchemaVersion int
		Baseline      struct{ Version, Commit string }
		Get, Head     HTTPObservation
	}
	raw, err := os.ReadFile(filepath.Join(oracleDir, upstream.SillyTavernVersion, "version-wire.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &tape); err != nil {
		t.Fatal(err)
	}
	if tape.SchemaVersion != 1 || tape.Baseline.Version != upstream.SillyTavernVersion || tape.Baseline.Commit != upstream.SillyTavernCommit {
		t.Fatalf("version wire does not belong to active pin: %+v", tape.Baseline)
	}
	for _, row := range []HTTPObservation{tape.Get, tape.Head} {
		if row.Status != 200 || row.Bytes != len(row.Body) || row.SHA256 != fmt.Sprintf("%x", sha256.Sum256([]byte(row.Body))) ||
			row.Headers["etag"] == "" || row.Headers["content-type"] != "application/json; charset=utf-8" {
			t.Fatal("invalid version wire observation")
		}
	}
	if tape.Get.Bytes == 0 || tape.Head.Bytes != 0 || tape.Get.Headers["etag"] != tape.Head.Headers["etag"] ||
		tape.Get.Headers["content-length"] != tape.Head.Headers["content-length"] {
		t.Fatal("GET and HEAD observation do not describe the same resource")
	}
	return tape.Get, tape.Head
}
