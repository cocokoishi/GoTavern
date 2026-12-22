package fixtures

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"testing"
)

// Only a source link to an exact locked repository and revision is an
// extension citation. The same SHA in prose remains a baseline claim.
const extensionGuide = "docs/beta2/oracle.md"

var extensionSource = regexp.MustCompile(`\]\(https://github\.com/([\w.-]+/[\w.-]+)/blob/([^/\s)]+)/[^\s)]+\)`)

func readPinDocument(root, rel string) (documentFile, error) {
	doc, err := readStrictDocument(root, rel)
	if err != nil || rel != extensionGuide || !extensionSource.MatchString(doc.text) {
		return doc, err
	}
	lock, err := readStrictDocument(root, "tests/browser/third-party-extensions.lock.json")
	if err != nil {
		return documentFile{}, err
	}
	var data struct {
		Selected []struct{ Repo, Commit string }
	}
	if err := json.Unmarshal(lock.bytes, &data); err != nil {
		return documentFile{}, err
	}
	pins := make(map[string]string)
	for _, item := range data.Selected {
		pins[item.Repo] = item.Commit
	}
	doc.text, err = extensionCitationText(doc.text, pins)
	return doc, err
}

func extensionCitationText(text string, pins map[string]string) (string, error) {
	var err error
	// Preserve line numbers and every other object ID for the general
	// baseline checker. Never add extension commits to declaredOtherPins.
	text = extensionSource.ReplaceAllStringFunc(text, func(link string) string {
		m := extensionSource.FindStringSubmatch(link)
		commit, ok := pins[m[1]]
		if !ok {
			return link
		}
		if commit != m[2] {
			err = fmt.Errorf("%s cites %s at %q, lock requires %q", extensionGuide, m[1], m[2], commit)
			return link
		}
		return strings.Replace(link, "/blob/"+commit+"/", "/blob/<locked>/", 1)
	})
	return text, err
}

func TestExtensionSourceCitations(t *testing.T) {
	doc, err := readPinDocument(documentsRoot, extensionGuide)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(doc.text, "/blob/<locked>/") {
		t.Fatal("no extension source links checked")
	}
	pin, err := pinnedCommitFromTree(documentsRoot)
	if err != nil {
		t.Fatal(err)
	}
	if bad := pinnedCommitMatches(doc, pin); len(bad) != 0 {
		t.Fatalf("valid guide rejected: %v", bad)
	}

	// A synthetic extension must be recognized only in its own link.
	const repo = "sample/addon"
	candidate := strings.Repeat("a", 40)
	pins := map[string]string{repo: candidate}
	link := "[source](https://github.com/" + repo + "/blob/" + candidate + "/index.js#L15)"
	if _, err := extensionCitationText(strings.Replace(link, candidate, pin, 1), pins); err == nil || !strings.Contains(err.Error(), repo) {
		t.Fatal("using the SillyTavern pin for the extension must name the mismatched repository")
	}
	for name, input := range map[string]string{
		"wrong repository": strings.Replace(link, repo, "sample/other", 1),
		"also in prose":    link + " " + candidate,
		"on next line":     link + "\n" + candidate,
	} {
		t.Run(name, func(t *testing.T) {
			text, err := extensionCitationText(input, pins)
			if err != nil {
				t.Fatal(err)
			}
			bad := pinnedCommitMatches(documentFile{rel: extensionGuide, text: text}, pin)
			if len(bad) != 1 || bad[0].value != candidate || bad[0].line != strings.Count(input, "\n")+1 {
				t.Fatalf("expected to reject the unverified occurrence, got %v", bad)
			}
		})
	}
	text, err := extensionCitationText(link, pins)
	if err != nil || len(pinnedCommitMatches(documentFile{rel: extensionGuide, text: text}, pin)) != 0 {
		t.Fatalf("restored source link rejected: %v", err)
	}
}
