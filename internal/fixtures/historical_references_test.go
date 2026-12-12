package fixtures

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cocokoishi/gotavern/upstream"
	"gopkg.in/yaml.v3"
)

// A source citation is not a live checkout input. The archive predates the
// 1.19.1 switch; never replace its old object IDs with the current pin. Match
// exact evidence, not an unrestricted second "good" SHA. A moved, duplicated,
// relabelled, deleted or changed citation must be reviewed explicitly.
const historicalStockCommit = "06bde939fb1e9c4c8d8641d810f0a916b5bce127"

var historicalObjectIDs = []string{
	historicalStockCommit,
	"5458a437f5665fb288b75fb457a2f8d0b6ffe633", // Windows ARM64 preview, not stock
	"3ff359d8d0cbcdff420993cf626a8c4c6d0e94a0", // Apple Silicon preview
	"d97c4d30c36071e05d59da21f420b05e09637d44", // Beta 1 release source
	"dc57f2d7828d5bb2d3ab722b1b1aa902ced29b84", // local rollback rehearsal, not a published object
}

func isHistoricalObject(value string) bool {
	for _, id := range historicalObjectIDs {
		if value == id {
			return true
		}
	}
	return false
}

func matchesHistoricalCitations(doc documentFile) bool {
	rel := filepath.ToSlash(doc.rel)
	want, known := historicalCitationSHA256[rel]
	if !known {
		return false
	}
	text := strings.ReplaceAll(doc.text, "\r\n", "\n")
	var citations strings.Builder
	for _, line := range strings.Split(text, "\n") {
		for _, id := range historicalObjectIDs {
			if strings.Contains(line, id) {
				citations.WriteString(line)
				citations.WriteByte('\n')
				break
			}
		}
	}
	if citations.Len() == 0 {
		return false
	}
	// Freeze entire machine-readable records, not just the commit member.
	// Prose and source comments may evolve outside their exact citations.
	payload := citations.String()
	if strings.HasSuffix(rel, ".json") {
		payload = text
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(payload))) == want
}

func TestArchivedPinsRemainHistorical(t *testing.T) {
	if len(historicalCitationSHA256) == 0 {
		t.Fatal("empty historical citation inventory")
	}
	for rel := range historicalCitationSHA256 {
		if !strings.HasSuffix(rel, ".md") && !(strings.HasPrefix(rel, "tests/browser/") && (strings.HasSuffix(rel, ".mjs") || strings.HasSuffix(rel, ".json"))) {
			t.Fatalf("not an archival carrier: %s", rel)
		}
		doc, err := readStrictDocument(documentsRoot, rel)
		if err != nil {
			t.Fatal(err)
		}
		if !matchesHistoricalCitations(doc) {
			t.Errorf("%s: historical citations changed or removed; review their provenance", rel)
		}
	}
	const rel = "tests/browser/fixtures/group-chat/pinned-oracle.json"
	old, err := readStrictDocument(documentsRoot, rel)
	if err != nil {
		t.Fatal(err)
	}
	pin, err := pinnedCommitFromTree(documentsRoot)
	if err != nil {
		t.Fatal(err)
	}
	if !matchesHistoricalCitations(old) || len(pinFamilyMismatches(old, pin)) != 0 {
		t.Fatal("original frozen group fixture was not recognized")
	}
	for _, doc := range []documentFile{
		{rel: "tests/browser/new.mjs", text: old.text},
		{rel: rel, text: strings.Replace(old.text, "1.19.0", "1.19.1", 1)},
		{rel: rel, text: old.text + "\n" + historicalStockCommit},
	} {
		if len(pinFamilyMismatches(doc, pin)) == 0 {
			t.Errorf("accepted a moved or altered historical recording: %s", doc.rel)
		}
	}
	for _, bad := range []documentFile{
		{rel: "docs/new.md", text: "Current: `" + historicalStockCommit + "`"},
		{rel: "docs/node-stock-tree.md", text: "Pinned: `" + historicalObjectIDs[4] + "`"},
		{rel: "docs/cross-platform-execution.md", text: "New target: `" + historicalObjectIDs[1] + "`"},
	} {
		if len(pinnedCommitMatches(bad, pin)) != 1 {
			t.Errorf("accepted unknown or moved citation in %s", bad.rel)
		}
	}
	for _, candidate := range []string{historicalStockCommit, pin} {
		bad := candidate[:38] + "0" + candidate[38:]
		if got := pinFamilyMismatches(documentFile{rel: "tests/browser/current.mjs", text: candidate[:9] + "," + bad + "," + bad}, pin); len(got) != 2 {
			t.Fatalf("adjacent malformed copies of %q not detected: %+v", candidate, got)
		}
	}
	for _, id := range append([]string{pin[:9], pin + "0"}, historicalObjectIDs...) {
		for _, key := range []string{"PINNED_BASELINE_COMMIT", "STOCK_SHA", "ref"} {
			doc := documentFile{rel: ".github/workflows/current.yml", text: key + ": '" + id + "'"}
			if len(workflowPinMismatches(doc, pin)) != 1 {
				t.Fatalf("accepted stale or truncated live input %s", doc.text)
			}
		}
	}
}

func TestActiveBrowserWorkflowPins(t *testing.T) {
	pin, err := pinnedCommitFromTree(documentsRoot)
	if err != nil {
		t.Fatal(err)
	}
	// A deleted, renamed or expression-substituted literal must not silently
	// turn the workflow spelling check into a pass over an empty set.
	read := func(name string, out any) {
		t.Helper()
		raw, err := os.ReadFile(filepath.Join(documentsRoot, ".github", "workflows", name+".yml"))
		if err != nil {
			t.Fatal(err)
		}
		if err := yaml.Unmarshal(raw, out); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	for _, name := range []string{"browser-differential", "group-chat-differential", "published-extension-smoke", "real-ui-oracle"} {
		var wf struct{ Env map[string]string }
		read(name, &wf)
		if wf.Env["PINNED_BASELINE_COMMIT"] != pin {
			t.Fatalf("%s: missing or stale stock input", name)
		}
	}
	var dropin struct {
		Jobs map[string]struct{ Env map[string]string }
	}
	read("dropin-qualification", &dropin)
	if dropin.Jobs["dropin-current-head"].Env["PINNED_BASELINE_COMMIT"] != pin {
		t.Fatal("missing or stale current-head drop-in input")
	}
	var replay struct {
		Jobs map[string]struct {
			Env      map[string]string
			Strategy struct {
				Matrix struct {
					Include []struct{ Version, SHA string }
				}
			}
		}
	}
	read("beta2-ordinary-replay", &replay)
	if replay.Jobs["stock-active-extra-replay"].Env["STOCK_SHA"] != pin {
		t.Fatal("wrong active-only replay input")
	}
	both := replay.Jobs["stock-replay"]
	if both.Env["STOCK_SHA"] != "${{ matrix.sha }}" || both.Env["STOCK_VERSION"] != "${{ matrix.version }}" {
		t.Fatal("detached replay version/commit pair")
	}
	expected := map[string]string{"1.19.0": historicalStockCommit, upstream.SillyTavernVersion: pin}
	for _, entry := range both.Strategy.Matrix.Include {
		if expected[entry.Version] == "" || expected[entry.Version] != entry.SHA {
			t.Fatalf("unexpected replay input: %+v", entry)
		}
		delete(expected, entry.Version)
	}
	if len(expected) > 0 {
		t.Fatalf("missing replay pairs: %v", expected)
	}
}

// This is a read-only snapshot of audited citation lines, not an update-on-test
// golden. Alpha.20's own generators, older source-location annotations and
// historical browser JSON describe their original revision. No workflow or
// unlisted path can use these entries.
var historicalCitationSHA256 = map[string]string{

	"AGENTS.md":                                            "d67ed249ca7e5e003fb787ff0ac96dee16fa7ec06ba1591f1ff3a5d056ee19ce",
	"ARCHITECTURE.md":                                      "bd900b75a500d5d24cc9f2df3ca65d88143be7eb5f1242af1651fb390cbe020a",
	"HANDOFF.md":                                           "bfbd415b281a1054637d87cc420e31eeaf70507d0e8d620480a63be8d936009a",
	"docs/SEMANTIC-COMPATIBILITY.md":                       "a96f76b732aacdfce07d96125a5d7194a6df8788a3f2e648a6af558eb10f7455",
	"docs/alpha16-agent-execution-plan.md":                 "9d9503031923d487551a6f9a4040f7e29ac96dae7111107fe48cce3628c91c2d",
	"docs/alpha16/README.md":                               "44d7d43bcc744060650b60a8a3f6136923de67040c09f222cfda6bb6739a7b99",
	"docs/alpha16/audit/a-request-path.md":                 "f05d32692eb5df634a9022f70fdd00b38eeb62a93c6840ac4e4a33689783593b",
	"docs/alpha16/audit/b-persistence-writers.md":          "78a6d91a0b1c9d3fdea2cbe21bfa8171a81e6777f520b2fa79681e7af4e5e21b",
	"docs/alpha16/audit/d-providers-startup.md":            "154087deb45ca95624bbeda74cb37bb4df176a1c779e528cca28b86f487a17d1",
	"docs/alpha16/audit/e-gates-harness.md":                "e7f450b9cd6be3afb30f035b3a0d9caeba8c874a2782bc76c56a5f0db0c0b328",
	"docs/alpha16/baseline/README.md":                      "9aed35e044305d4fefb6753c2ced58ef796fc0cc8ad1bb780e71b19ebc39bcc9",
	"docs/alpha16/handoff-ledger.md":                       "bdecf20a1528717682f0f625c6a81c10f0bfd39a65835a703c9577ffc5b1e945",
	"docs/alpha17/README.md":                               "e4c12e0a5c642068451df687b5b41468fab11293d19436d6913834557608d73d",
	"docs/alpha17/catalog/00-index.md":                     "49d44636b0449c730d14c0de9e6fb72de79df5e0b8df6d843c348313c528ac12",
	"docs/alpha17/evidence-contract.md":                    "e31704c4e26fe33f9b9ee864b7344c40e4b80ac07eaf0417f8822b445b7e8b57",
	"docs/alpha17/handoff-ledger.md":                       "4af40853498c48cea7bfc23b8b5c2f6960759929a7af86435fe86dcbab9c0e70",
	"docs/alpha17/niche-scenario-catalog.md":               "49d44636b0449c730d14c0de9e6fb72de79df5e0b8df6d843c348313c528ac12",
	"docs/alpha17/readme-restructure.md":                   "7225a3023461e05dfd9fe4a5b7065fe82a4604e4ae0f1587f2944c4847ce7d31",
	"docs/alpha17/release-evidence.md":                     "ecd610b1dfe9896467f51b084f132e71b8681f4a5fd7c0dbec81fd449e9b6b23",
	"docs/alpha17/same-sha-evidence.md":                    "e31704c4e26fe33f9b9ee864b7344c40e4b80ac07eaf0417f8822b445b7e8b57",
	"docs/alpha17/source-audit.md":                         "d7b5eafc651d031d2aa87638fc03407fdbafbfd9d9f4f63bda7d88379b28c609",
	"docs/alpha18/README.md":                               "2fe8c5b7233264c196f2939e1fa4f743544612faa238065fc5ae75de23c0e6b6",
	"docs/alpha18/evidence-contract.md":                    "1bcd977a5e0376f9ab0779c164963d914a787fa0333a51c0b49595b0721a92c3",
	"docs/alpha18/handoff-ledger.md":                       "c70a52e45600fb5768c7a8452aea8c04349abcca3c1c56e87bd74fe79ea243e3",
	"docs/alpha18/release-evidence.md":                     "65dac3887359c98596961bf1f198b024d0af730dad0a9c9b4ad70dd19f643c26",
	"docs/alpha18/same-sha-evidence.md":                    "7bd32de2ebae6a5e4033cb27a6038b0f67691af382f00689dce41fe941e93309",
	"docs/alpha19/CHARTER.md":                              "e1c2b51c32fc72c8ad4e4767d3d62dc14e4cd0219ac1d8c543f59cfa82fdac82",
	"docs/alpha19/README.md":                               "821f9d80defbac690d3eaa53babbb9a67f9bd805340a6076c0383ad941d23c71",
	"docs/alpha19/evidence-contract.md":                    "5c7fe1ed95a823b1c2e727c4edd16cbd005798ad158aaaff5a5347ec77967407",
	"docs/alpha19/findings/baseline-p0.md":                 "5d91774db1e1fcd558811712d3e9a022cd7d31f07f1ad3e9ae0bef366d79e27f",
	"docs/alpha19/findings/layer-b-conditional-get.md":     "512e0a03485e1be116cc10163aca1af1db19800d38a641d288f2ebdfa50edea6",
	"docs/alpha19/oracle/corpus.md":                        "50ce9275cf31e0e39cadf629d2c21cdc56f4993653243a81d9e6967202ec57da",
	"docs/alpha19/oracle/release-admissible-run.md":        "7121247773801ac9f6a524f906b511e096f37c9962ff63f47ca7a20b407fd592",
	"docs/alpha19/release-evidence.md":                     "6c7d8d84d4540d6545b5f8002e912cc8534fc7da26afff1c2c1df1065725ae01",
	"docs/alpha19/same-sha-evidence.md":                    "085af8288bf4bafd36ba5d05d3643dbb359271984153d8fdd06128e9046c0b38",
	"docs/alpha20/CHARTER.md":                              "40b0cad0d734a2f3ed4814fc4f7ebec5a4c2843d7cad3e2ddeea8e7fcbfe0e6b",
	"docs/alpha20/decision-log.md":                         "59b995ee058c2dc8887a75f0a56ba78bbbda15dd349dbec1977a780d95210d7c",
	"docs/alpha20/oracle/README.md":                        "ecc421e42b6914fd786f08dcacdce948fd5e7954806bfe240297ce82ed71bc72",
	"docs/alpha20/oracle/character-cache.md":               "c8b9dcc5bec4380d96b11b6fe006071a0af10817780b0f011f7d3b82b7562d8e",
	"docs/alpha20/oracle/chat-integrity.md":                "a201614b4210822e7fa1573473668811ffc522558f590010d31c3434bb35e103",
	"docs/alpha20/oracle/corpus-tiers.md":                  "50ce9275cf31e0e39cadf629d2c21cdc56f4993653243a81d9e6967202ec57da",
	"docs/alpha20/oracle/group-save-backup.md":             "8c73bafa4279770c949d3b0f873e4593034a4719fd1dbb203d5e4212f746b88c",
	"docs/alpha20/oracle/pinned-data-template.md":          "450171cb8d8d186e6937b02af1c782d051cc1ef9ad24bddc0c0812fe9c17bddd",
	"docs/alpha20/release-evidence.md":                     "9c2c582835ff4a43c192c9b1d67ff8b41fd0bde47bc19885a1466c33494852c8",
	"docs/alpha20/same-sha-evidence.md":                    "3fe23cc269b8b87cc534a5314225a390cd85a0282745338eee4fcda84dcd123c",
	"docs/api-inventory.md":                                "14033d4dbf6c72f75b2197f88df537f7d4c8ef82a68eca9fdadd3014e81fc9b9",
	"docs/beta1/README.md":                                 "853c065e7ccebbc4021743184aea3ddf30aa850463740fe49101bc06d87cc2c0",
	"docs/beta1/install-verification.md":                   "fec4bd432e1d885cb2cebe1fa4a669f1b13023f83a256abd8feee8209709fd7c",
	"docs/beta1/release-evidence.md":                       "4848de5464134479eeb98df202a8a8fe3a4b18d2494fa80f41b57fa8810233b7",
	"docs/beta1/same-sha-evidence.md":                      "4d1c9f84d86b6bee95017bcec98b4df45c211735d6dfc9a6b41106b7ab4a4668",
	"docs/browser-stability.md":                            "e06def132f31839f4e338f1a5416491758e8a77d182587397158bd0895f914f4",
	"docs/combination-journey.md":                          "b8a4babc1a9a4a3094fac50bdd040aef48c02b64ee9a035e7eaedd3ac51f4546",
	"docs/compat-matrix.md":                                "38b3674c293f8d9d54c3e9850f8870dbd893944bef5a3d2c5472157f5ce09b0f",
	"docs/compatibility-matrix.md":                         "03bf643fa4e7dafa5101633de88f3a4eee10671e1009cec75819e618ed377050",
	"docs/config-inventory.md":                             "8452ffe5dfae47a3d76479bafbec49e7ee15373b59a9ab71a2fd1ecd28769a23",
	"docs/config-parity.md":                                "71af5be11a6dd60ffd0dfb54c233d2534a5cb5bcdaa1055a9a3685a77615144d",
	"docs/cross-platform-execution.md":                     "0f720744352d2544fa25f1d3712201255c6d450b3c21f7751495c999ae3eeaa5",
	"docs/data-layout.md":                                  "e543d85ccd8874b1f9b93166a51c869a783f3c9fb1c65acd809a3f38f122ec20",
	"docs/gap-sweep.md":                                    "93eda1fc536cde522ef423e6c00a57edc74533591b4b4af415e3b0ce7ff2a6cb",
	"docs/helper-state-semantics.md":                       "90f1d2d992c91a7e726624a1c301aa1ece704abb3a91b2cc6da0cd63c1ad986b",
	"docs/node-stock-tree.md":                              "62d9c2139472573c06bc2ddfd21cf13552c9c6d2f25fe567148614abce54e4d5",
	"docs/persistence-resume.md":                           "6f43481de4ad2cc02b6bb515073d65348e73ac7f051c0d40b8cfbe140214302d",
	"docs/preset-semantics.md":                             "25877fa97f858298f627acd6c1d5cc2e2a8204427c93c2492e15f8dcbf5aa89c",
	"docs/release-checklist.md":                            "4fd509956425931dd3f1778859722398c5644406f5ed3d80f91aa14a767a53fb",
	"docs/release-notes-v0.1.0-alpha.14.md":                "174d24ed18b5f0571d55a2ed1b8fe329ad72a43dd87bbf6591bbeee33ecc22ef",
	"docs/release-notes-v0.1.0-alpha.17.md":                "e6dcd723be6ffb860140b7645220f6e72b05eaf552698d7c542a1bbc9797b055",
	"docs/release-notes-v0.1.0-alpha.18.md":                "e678c676796ece05c9a95cd4cfc42a3d6d94b5adf0735af29998875cf9397eb9",
	"docs/release-notes-v0.1.0-alpha.20.md":                "8ff983a7eb16444b2b2a936451107a4cb7b349a90acc8fa93cd481a0e0b6129e",
	"docs/release-notes-v0.1.0-alpha.9.md":                 "e8e5f19ed7163ab641e756c6856ffa56c0d741918378736caf774091267a7218",
	"docs/release-notes-v0.1.0-beta.1.md":                  "7e4030d836196ad555d5f9c1f3298f46bba296e5c24317603d9762c1f5d8c82d",
	"docs/releases/v0.1.0-alpha.10.md":                     "c30d778c296a3250e14a5668260fd64925b1763665ec8b2beb4d326e8f26cd7c",
	"docs/releases/v0.1.0-alpha.8.md":                      "41e43263c4cc3bd689fe2d699d0c782217f7d513c0503becaa6176192c249dd7",
	"docs/remote-embeddings-decision.md":                   "62f421adf816aa68aea2b0c6ed8f9681cbc2700306e87e3dd9af77581d3c2562",
	"docs/startup-inventory.md":                            "9d5fd705dc5fae52a646b844dd7edeb7b4041a56cc3dd9298a97d90f5c24e922",
	"docs/surfaces/backgrounds.md":                         "ae47f74103c969d2360f86dbd67d8ba1e8f14fa148f8427045ab2002561abb5d",
	"docs/surfaces/continue.md":                            "ae47f74103c969d2360f86dbd67d8ba1e8f14fa148f8427045ab2002561abb5d",
	"docs/surfaces/handback.md":                            "ae47f74103c969d2360f86dbd67d8ba1e8f14fa148f8427045ab2002561abb5d",
	"docs/tokenizer-parity-plan.md":                        "96e80291496a52a716ab44dc4f995e1b6d42504507a9ceaa203b23598e61b41b",
	"tests/browser/a20-corpus-report.mjs":                  "aa0a0b1a172656d9db35121081be2ad987bf8f956d7a39e541e83cf03b8f640d",
	"tests/browser/a20-probe-kit.mjs":                      "4b49366614b7c6aad610f4052871c7c3eb2f41beab63872c05bf84106e33e0e6",
	"tests/browser/authors-note-comparison.json":           "e083540860e8fc764a8caea867bd9d010b3b8604aa868d899c8603a26ccf6116",
	"tests/browser/compare-regex-legs.mjs":                 "95d8313e6d17e2a2e3eb92ddd40caba047ac162755c5839066817bf29710af96",
	"tests/browser/extensions/e03e04-profile-kit.mjs":      "fc3e398d6042e3bf555293521a5883115995403d1611b900dfe672f05a61a952",
	"tests/browser/fixtures/authors-note-pinned.json":      "1a907f97277e1cd461e188d3bccb8fc4db429465aa0a791b93bdd0e2f7f036a3",
	"tests/browser/fixtures/custom-source-settings.json":   "d8ed4048e7f6f0735070632619f917926e287648afea1e98e300b85c0cf18327",
	"tests/browser/fixtures/group-chat/pinned-oracle.json": "0917f569f2694549c227531b69dd84fff542ceeb9a160c07333262f0316457f6",
	"tests/browser/fixtures/preset-complex-settings.json":  "b576e229c91e4404915f6a8e0e2124adcda6dabf8db8adc75f873b9998e34299",
	"tests/browser/helper-variables-comparison.json":       "cc4e49669e150c99b637f84043ab651ec7e2c4706b705c96eb40497cc1a14c07",
	"tests/browser/helper-vars-generate-probe.mjs":         "351a29d5ca4e6e95a0134c4a90eff24afbf9151b66a0cc435ac55011a4d08c58",
	"tests/browser/helper-vars-probe.mjs":                  "82e77ffe7b9bc61702915259d483fd4d9f08b4585df749e37cb5729f044a3e7a",
	"tests/browser/worldinfo-slots-comparison.json":        "9742f8e0a502a1a7a6a3c47443cf1b1c4c61974914711dcf979b142595f964bb",
	"tests/browser/worldinfo-slots-kit.mjs":                "35ff994bd7272d1267bacead4576af0f7c8f095eb0e058ddb393bc256db5774e",
	"upstream/tokenizers/PROVENANCE.md":                    "09bfbfa3f4df2355853e66b8d480ff746cea0cb1d8eaec166c42ff5d5b2752f8",
}
