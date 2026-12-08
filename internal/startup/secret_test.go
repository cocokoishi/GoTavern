package startup

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

type cookieSecretOracle struct {
	SchemaVersion int
	Baseline      struct{ Version, Commit string }
	Scenarios     map[string]cookieSecretObservation `json:"scenarios"`
}

type cookieSecretObservation struct {
	FileBytes            int    `json:"fileBytes"`
	DecodedRandomBytes   int    `json:"decodedRandomBytes"`
	SHA256               string `json:"sha256"`
	ReturnedMatchesFile  bool   `json:"returnedMatchesFile"`
	PreexistingPreserved bool   `json:"preexistingBytesPreserved"`
}

func readCookieSecretOracle(t *testing.T, file, version, pin string) cookieSecretOracle {
	t.Helper()
	body, err := os.ReadFile(filepath.Join("..", "..", "tests", "oracle", file))
	if err != nil {
		t.Fatal(err)
	}
	var fixture cookieSecretOracle
	if err := json.Unmarshal(body, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.SchemaVersion != 1 || fixture.Baseline.Version != version || fixture.Baseline.Commit != pin || len(fixture.Scenarios) != 5 {
		t.Fatal("incorrect cookie fixture baseline or case count")
	}
	return fixture
}

func TestInitializeCookieSecretMatchesPinnedNode(t *testing.T) {
	for _, b := range []struct{ version, pin, file string }{
		{"1.19.0", "06bde939fb1e9c4c8d8641d810f0a916b5bce127", "sillytavern-1.19.0-cookie-secret.json"},
		{"1.19.1", "82b64a45c34facbc98ff4b9f33c067d3ccab6a17", "1.19.1/cookie-secret.json"},
	} {
		t.Run(b.version, func(t *testing.T) { replayCookieSecret(t, readCookieSecretOracle(t, b.file, b.version, b.pin)) })
	}
}
func replayCookieSecret(t *testing.T, fixture cookieSecretOracle) {
	t.Helper()
	freshRoot := t.TempDir()
	secret, result, err := InitializeCookieSecret(freshRoot, "")
	if err != nil {
		t.Fatal(err)
	}
	if result != (CookieSecretResult{Generated: true}) {
		t.Fatalf("generated secret result = %+v", result)
	}
	decoded, err := base64.StdEncoding.DecodeString(secret)
	if err != nil {
		t.Fatalf("generated secret is not base64: %v", err)
	}
	generated := fixture.Scenarios["generated"]
	freshBytes, err := os.ReadFile(filepath.Join(freshRoot, "cookie-secret.txt"))
	if err != nil || string(freshBytes) != secret {
		t.Fatal("generated value did not match disposable file")
	}
	if len(secret) != generated.FileBytes || len(decoded) != generated.DecodedRandomBytes || !generated.ReturnedMatchesFile {
		t.Fatalf("generated secret observation = %d chars/%d random bytes; Node oracle = %+v", len(secret), len(decoded), generated)
	}

	dataRoot := t.TempDir()
	secretPath := filepath.Join(dataRoot, "cookie-secret.txt")
	legacy := "pinned-legacy-cookie-secret"
	secret, result, err = InitializeCookieSecret(dataRoot, legacy)
	if err != nil {
		t.Fatal(err)
	}
	if secret != legacy || result != (CookieSecretResult{Migrated: true}) {
		t.Fatalf("legacy migration returned unexpected value or result: %+v", result)
	}
	verifyCookieSecretFixture(t, secretPath, fixture.Scenarios["migrated"])

	dataRoot = t.TempDir()
	secretPath = filepath.Join(dataRoot, "cookie-secret.txt")
	if err := os.WriteFile(secretPath, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	legacy = "pinned-empty-file-legacy-secret"
	secret, result, err = InitializeCookieSecret(dataRoot, legacy)
	if err != nil {
		t.Fatal(err)
	}
	if secret != legacy || result != (CookieSecretResult{Migrated: true}) {
		t.Fatalf("empty-file legacy migration returned unexpected value or result: %+v", result)
	}
	verifyCookieSecretFixture(t, secretPath, fixture.Scenarios["emptyFileMigrated"])

	dataRoot = t.TempDir()
	secretPath = filepath.Join(dataRoot, "cookie-secret.txt")
	if err := os.WriteFile(secretPath, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	secret, result, err = InitializeCookieSecret(dataRoot, "")
	if err != nil {
		t.Fatal(err)
	}
	if !result.Generated {
		t.Fatalf("empty-file generation result = %+v", result)
	}
	decoded, err = base64.StdEncoding.DecodeString(secret)
	if err != nil || len(secret) != fixture.Scenarios["emptyFileGenerated"].FileBytes || len(decoded) != fixture.Scenarios["emptyFileGenerated"].DecodedRandomBytes {
		t.Fatalf("empty-file generated secret = %d chars/%d random bytes, decode error = %v", len(secret), len(decoded), err)
	}
	verifyCookieSecretFixture(t, secretPath, fixture.Scenarios["emptyFileGenerated"])

	dataRoot = t.TempDir()
	secretPath = filepath.Join(dataRoot, "cookie-secret.txt")
	existing := []byte("existing-cookie-secret")
	if err := os.WriteFile(secretPath, existing, 0o600); err != nil {
		t.Fatal(err)
	}
	secret, result, err = InitializeCookieSecret(dataRoot, "ignored-legacy-secret")
	if err != nil {
		t.Fatal(err)
	}
	if secret != string(existing) || result != (CookieSecretResult{Existing: true}) {
		t.Fatalf("existing secret returned unexpected value or result: %+v", result)
	}
	verifyCookieSecretFixture(t, secretPath, fixture.Scenarios["existing"])

	second, secondResult, err := InitializeCookieSecret(dataRoot, "different-legacy-secret")
	if err != nil {
		t.Fatal(err)
	}
	if second != secret || secondResult != (CookieSecretResult{Existing: true}) {
		t.Fatalf("second initialization returned unexpected value or result: %+v", secondResult)
	}
}

func verifyCookieSecretFixture(t *testing.T, path string, expected cookieSecretObservation) {
	t.Helper()
	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(body)
	if len(body) != expected.FileBytes || (expected.SHA256 != "" && hex.EncodeToString(digest[:]) != expected.SHA256) || !expected.ReturnedMatchesFile {
		t.Fatalf("cookie-secret file observation differs from stock (%d bytes)", len(body))
	}
}

func TestInitializeCookieSecretSerializesConcurrentGeneration(t *testing.T) {
	dataRoot := t.TempDir()
	const callers = 8
	secrets := make(chan string, callers)
	results := make(chan CookieSecretResult, callers)
	errors := make(chan error, callers)
	var wait sync.WaitGroup
	for index := range callers {
		wait.Add(1)
		go func(index int) {
			defer wait.Done()
			secret, result, err := InitializeCookieSecret(dataRoot, fmt.Sprintf("legacy-secret-%d", index))
			if err != nil {
				errors <- err
				return
			}
			secrets <- secret
			results <- result
		}(index)
	}
	wait.Wait()
	close(errors)
	for err := range errors {
		t.Error(err)
	}
	close(secrets)
	close(results)
	var first string
	for secret := range secrets {
		if first == "" {
			first = secret
		} else if secret != first {
			t.Fatalf("concurrent secret values differ: %q vs %q", secret, first)
		}
	}
	migrated := 0
	existing := 0
	for result := range results {
		if result.Migrated {
			migrated++
		}
		if result.Existing {
			existing++
		}
	}
	if migrated != 1 || existing != callers-1 {
		t.Fatalf("concurrent initializer outcomes: migrated=%d existing=%d", migrated, existing)
	}
}
