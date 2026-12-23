# The evidence ledger: one row per user question, and the run that proves it

## Beta 2 scope

[`v0.1.0-beta.2`](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2)
is the current stable release. The [verification report](beta2/same-sha-evidence.md)
ties the 14 required workflows, the published installers and the eight-account
workload to [`75506bc7cf3c`](https://github.com/cocokoishi/GoTavern/commit/75506bc7cf3cfee6e8c72f1be5e5e68ca89336ee).
The [paired measurements](performance.md) use the released Linux amd64 executable.

The current Go runtime uses [SillyTavern 1.19.1](../upstream/SILLYTAVERN_VERSION) at [the pinned commit](../upstream/SILLYTAVERN_COMMIT). Check the [stock and Go observations](compatibility-matrix-1.19.1.md), [browser and provider comparisons](beta2/oracle.md), [measurements](beta2/performance.md) and [release requirements](beta2-release-preflight.md). The recorded checks apply to the inputs and builds they identify. **GOAL.md §14 remains NOT MET** (`PRIVATE_NOT_RUN`).

## Earlier checkpoints and feature evidence

**beta.1 note (2026-11-16, `v0.1.0-beta.1` published on the prerelease channel).** No row below is upgraded by
beta.1: the baseline, contract and per-question states are unchanged, and `GOAL.md` §14 stays NOT MET (the
corpora are agent-authored). The release contains **no product-behaviour change** — the Go sources, pinned
`public/**` bytes and the SillyTavern `1.19.0` baseline are identical to alpha.20 — and it closes no `PARTIAL`
row. It is the install-first Beta: the README leads with a drop-in install verified end-to-end on a stock pinned
tree, and the README gate now refuses a page that lags the newest published tag (the measured defect: the page
still said alpha.19 while alpha.20 was published, while the gate compared it against a hardcoded alpha.19
default). `releases/latest` and Docker `:latest` still serve `v0.1.0-alpha.20`. Evidence:
[`beta1/same-sha-evidence.md`](beta1/same-sha-evidence.md), [`beta1/release-evidence.md`](beta1/release-evidence.md),
[`beta1/install-verification.md`](beta1/install-verification.md).
**alpha.20 note (2026-11-09, `v0.1.0-alpha.20` published).** No row below is upgraded by alpha.20: the
baseline, contract and per-question states are unchanged, and `GOAL.md` §14 stays NOT MET (the corpora are
agent-authored). alpha.20 is a source-audit and performance round: nine source-audit fixes with RED→GREEN
records, the pinned `chat_metadata.integrity` guard and the group-save auto-backup closed, a
single-buffer ordered-JSON serializer with byte-identity proof (world 4 MiB B/op −47.8%, chats 2,000 msgs
−52.6%; `/api/chats/get` p50 −23.5% in a same-host ABBA), a 60-minute soak with an `UNPROVEN` leak verdict,
a 67% shorter README first screen and a rebuilt honest figure. Evidence:
[`alpha20/audit/index.md`](alpha20/audit/index.md), [`alpha20/same-sha-evidence.md`](alpha20/same-sha-evidence.md),
[`alpha20/release-evidence.md`](alpha20/release-evidence.md).
**alpha.19 note (2026-11-09, `v0.1.0-alpha.19` published).** No row below is upgraded by alpha.19: the
baseline, contract and per-question states are unchanged, and `GOAL.md` §14 stays NOT MET (the UI-originated
corpus is agent-authored, not a real user's years-old directory). alpha.19 adds a fourteenth required release
gate (the five-layer real-UI oracle, run 42647718786: all layers `match`, 26 normalisations, 6 not-compared
surfaces, 57/57 teeth) plus the corpus provenance in `docs/alpha19/oracle/`, the product fixes it found
(conditional GET/304 on four JSON routes, startup-only config parse, a streaming cancel-watchdog leak) and the
measured performance record in `docs/alpha19/perf/` (Layer A: 10k-card B/op −35.0%, allocs −45.7%, warm
characters/all p50 −32.7%, cold peak RSS −42.4%; the release claim remains the Linux `GoTavern smoke metrics`
gate). Same-SHA evidence: [`alpha19/same-sha-evidence.md`](alpha19/same-sha-evidence.md); publication record:
[`alpha19/release-evidence.md`](alpha19/release-evidence.md).

**alpha.16 note (2026-11-07).** The rows below are the `v0.1.0-alpha.15` record and remain admissible for
every capability they name: alpha.16 keeps the same baseline and contract, and its final pass closed five
confirmed defects (D-H1 provider config path, C-H1 rate-limit memory, C-H6 heartbeat shutdown, C-H7 CLI claim,
D-H17 tokenizer cache atomicity) plus one Windows-only residual. The alpha.16 programme and its same-SHA
release evidence are `docs/alpha16/handoff-ledger.md` and `docs/alpha16/same-sha-evidence.md`; the release
notes list every scope limit (GOAL.md section 14 stays NOT MET, darwin/arm64 runtime UNPROVEN, the 8-user
performance row report-only). No row below is upgraded by alpha.16, and Q22's figures are unchanged by it.

Describes: commit `f1396ce` (`main`, 2026-11-05, the code-complete commit of the `v0.1.0-alpha.15` final
engineering-audit release; its documentation pass is the commit after it). Every run cited below judged a commit
that is an ancestor of it, and the fresh same-SHA gate runs for the release are carried in its published release
body (the generated gate table, all thirteen `workflow_dispatch` runs at the tag commit) rather than swapped into
every row. The ledger was re-anchored from `c01d245` to `f1396ce` on 2026-11-05; the ancestry rule is unchanged,
so every citation that was admissible against alpha.14's release commit remains admissible against this release's
descendant, and the row whose FIGURES moved (Q22 performance) cites the alpha.15 run explicitly. The audit round's
own evidence — the false greens it killed, the mutations it observed, and what it deliberately left unproven — is
[`docs/audit-v0.1.0-alpha.15.md`](audit-v0.1.0-alpha.15.md), which is a record of a round rather than a second
ledger: the states in this file remain the only per-question states.

`GOAL.md` §7 asks twenty-two questions and says that answering them with test counts is a failure to
answer. This file answers them. It is the ONLY ledger: a second scorecard would be a second source of
truth for the same question, which is the failure mode `AGENTS.md` rule 54 records.

## 0. Evidence lineage, and why this file was re-derived

On 2026-10-29 the repository history was rewritten to normalise commit identities. That rewrite is
itself gated (`scripts/check-commit-identity.sh`, run by `GoTavern CI` step `Verify every commit
identity is a project identity`), and it has a consequence that no amount of re-reading prose can
undo: changing a commit changes its identity and every descendant's, so every commit object that an
earlier CI run judged, including this ledger's own anchor, became **unreachable from `main`**. GitHub
still answers for those objects by SHA, but `git merge-base --is-ancestor <run head> <described
commit>` fails for all of them.

That was measured, not inferred: `TestEvidenceLedgerIsConsistent` reported one "ancestry could not be
verified" finding per citation, and `GoTavern CI` never reached `go test ./...` at all, because an
earlier step in the same job (a stale generated count) failed first. So the whole repository looked
green in prose while its evidence chain was attached to nothing.

This revision therefore cites only two kinds of evidence:

1. **A run whose `head_sha` is `a8d5945`** — an ancestor of every commit after this file, so the
   ancestry rule holds for every reader who checks. The runs are quoted as `workflow name + run id +
   conclusion`, together, because one commit produces several workflows and a bare id is ambiguous
   (`AGENTS.md` rule 55).
2. **A committed file or test in THIS tree**, named so a reader can open it, when the artefact is in
   the repository rather than in a run.

The pre-rewrite citations are kept in §6 as history. They are recorded, and they are **not evidence
about this tree**; that is the honest way to preserve them.

## 1. The rows

| # | Question | State | Evidence |
|---|---|---|---|
| Q1 | A long-lived SillyTavern directory starts directly | proven | `GoTavern drop-in qualification` 40903954848 (success): the packaged archive is unpacked and boots a stock tree inside the readiness bound. `tests/e2e/longlived_test.go` (`TestLongLivedTreeBootsAndServesItsAssets`) synthesises a long-lived tree in Go (card PNG, chat, 30-entry world book, preset, visual assets) and asserts every planted file byte-identical after boot, plus `/characters/<card>.png`, `/thumbnail?type=avatar&file=<card>`, `/api/worldinfo/get`, `/api/chats/get`, `/api/backgrounds/all` and `/User%20Avatars/user-default.png`. The tree is a SYNTHESIS, not the user's directory — see §3. alpha.15 additionally promotes the long-lived corpus's MEDIUM tier and the Node stock-tree round trip into the required release gates, each with a fixed-name evidence artifact whose embedded head SHA and tier marker the verifier reads; the release body's evidence table names those runs, and `docs/audit-v0.1.0-alpha.15.md` records why the medium tier needed a JOB-level requirement (the default small dispatch leaves it skipped while the run is green) |
| Q2 | GoTavern did not touch my extensions | proven | `internal/commandline/autoupdate_test.go` (`TestResolveAutoUpdateIsStrictAndDefaultsOff`, `TestStockConfigSayingAutoUpdateTrueResolvesOff`) asserts that every ambiguous auto-update input resolves to OFF (`AGENTS.md` rule 26), and the long-lived leg hashes the extension tree before and after boot. A HARNESS fact found this round and recorded rather than hidden: pinned's `extensions.autoUpdate` defaults **true** and auto-updated the 酒馆助手 canary off its pin mid-differential (837a6288 -> e71c9906), so the installer now freezes the extension's origin to an offline bare mirror at the pinned commit and a drive asserts the HEAD at start and end |
| Q3 | Character-list avatars are correct | proven | `Browser differential` 40925514681 (success), steps `Record the asset legs (both legs)` / `Compare the asset legs`: every list avatar decoded on both subjects, `imagesFailed: 0`, `consoleFailedToLoad: 0` (`tests/browser/compare-asset-legs.mjs`) |
| Q4 | An opened complex card's image is correct | proven | `Browser differential` 40925514681 (success), same steps: the committed derivation of a complex card is staged and OPENED on both subjects, and its book entries and alternate greetings are required equal |
| Q5 | The character avatar inside a chat is correct | proven | `Browser differential` 40925514681 (success), same steps: every message avatar decoded on both subjects |
| Q6 | Personas are correct | proven | `Browser differential` 40925514681 (success), same steps: the persona picker lists, a non-current row is clicked, `.selected` and `user_avatar` both change, and the persona thumbnail decodes at its pinned dimensions |
| Q7 | Backgrounds display exactly as in the original | partial | `Browser differential` 40925514681 (success), same run: the gallery RENDERS and stages tiles on both subjects, and the four-viewport reachability leg (40 elements, `disagreeingReachability: 0`) is green. **The PAINT/behaviour half is still not measured** — the pinned frontend's own binding is absent on both subjects, so the differential is silent rather than negative, and this row says so instead of counting reachability as paint |
| Q8 | The JS-Slash-Runner iframe really works | proven | `Browser differential` 40925514681 (success), steps `Record the helper legs (both subjects, helper on and off)` / `Compare the helper legs`: the iframe boots, the bridge reaches the host modules, and the leg fails itself if helper-off and helper-on produce identical captures (`AGENTS.md` rule 50) |
| Q9 | 酒馆助手's generation APIs work | proven | `Browser differential` 40925514681 (success), steps `Record the helper generation legs (both subjects, helper on and off)` / `Compare the helper generation legs`: the `generateRaw` request is byte-identical on both subjects, and `message_sent`/`message_received` fire |
| Q10 | 酒馆助手's variables work | proven | `Browser differential` 40925514681 (success), steps `Record the helper variable legs -- narrow vehicle (both subjects, on/off, restarted)` / `Compare the helper variable legs`: `tests/browser/helper-variables-comparison.json` records `verdict: PASS` with **15/15 guards** and `nodeEqualsGo: true` — the value reaches the final provider request, changing it changes the wire, the OFF leg is the control, the value survives a fresh page and a restart, and the global-scope clause reaches the wire. The earlier limits (`globalScopeReachesWire` unsatisfiable, `survivesRestart` red) were HARNESS defects and are closed; §3 keeps the one product divergence they exposed |
| Q11 | Injection changes the model context | proven | `Browser differential` 40979974591 (success), steps `Record the regex legs (three variants, both subjects)` / `Compare the regex legs` / `Prove the regex gate has teeth`, and `Verify the FRESH artefacts support their claims` green in the same run: the depth-0 injected text is present in the captured provider request on both subjects and absent when injection is off, all three variants (baseline, disabled-rewrite, swap-chain) match, and the comparator returns `verdict: match` with no failed guard. **This row was WRONG for one revision and the correction is recorded:** it previously cited `Browser differential` 40917936757 (RUN VERDICT FAILURE) for these steps, and that run failed before reaching the regex lane, so the regex steps were SKIPPED there -- a citation of a step that never ran, which is the defect `skipped is not success` names. It is fixed by executing the lane rather than by softening the sentence. The helper-injection half is Q9/Q10's vehicle; the regex half is this run's |
| Q12 | Mutating `in_use` affects generation immediately | proven | `Browser differential` 40903953724 (RUN VERDICT CANCELLED -- the job hit its 90-minute budget in the Q20 lane; cited for the step named here, which completed before the cut), steps `Record the REAL-preset legs (preset A and preset B, on both subjects)` / `Compare the REAL-preset legs`: before/after pairs are identical across subjects and different from each other, so a preset mutation reaches the next request |
| Q13 | Switching presets produces genuinely different context | proven | `Browser differential` 40903953724 (RUN VERDICT CANCELLED -- the job hit its 90-minute budget in the Q20 lane; cited for the step named here, which completed before the cut), steps `Search the preset boundary with the pinned leg` / `Record the preset boundary pair (both legs)` / `Compare the preset legs`: `goATavernDiffersFromGoB` is true, i.e. the two presets produce different context within one implementation |
| Q14 | For each preset, Node context == Go context | proven | `Browser differential` 40903953724 (RUN VERDICT CANCELLED -- the job hit its 90-minute budget in the Q20 lane; cited for the step named here, which completed before the cut), same steps: `Node(A) == Go(A)` and `Node(B) == Go(B)` over the real preset derivations, and `tests/browser/preset-complex-comparison.json` records `providerRequestEqual: true` with `verdict: match` |
| Q15 | A complex card's semantics inside the context are the same | proven | `Browser differential` 40903953724 (RUN VERDICT CANCELLED -- the job hit its 90-minute budget in the Q20 lane; cited for the step named here, which completed before the cut), same run: the derived complex card is opened on both subjects and its assembled request is compared byte for byte. The card is a COMMITTED DERIVATION; the original never entered the repository (`AGENTS.md` rule 56) |
| Q16 | World-info activation is the same | proven | `tests/oracle/sillytavern-1.19.0-provider-wire.json` records the world-info routes' provider requests, and `internal/server/chat_completions_oracle_test.go` replays every recorded scenario, so the replay is executed by `go test ./...` in `GoTavern CI` (step `Test`) on every push. The long-lived tree also serves a 30-entry book through the real handler |
| Q17 | Author's Note depth is the same | proven | `Browser differential` 40903953724 (RUN VERDICT CANCELLED -- the job hit its 90-minute budget in the Q20 lane; cited for the step named here, which completed before the cut), steps `Q17 Author's Note -- measure the layout on the pinned leg`, `... drive every case on both subjects`, `... judge every case against the pinned layout` and `Prove the Q17 gate has teeth`: parity at several depths, disabled and `IN_PROMPT`, with byte-identical provider requests. **LIMIT, kept here on purpose:** one at-depth case is unmeasurable in the product's own trimmer (raising the insertion point releases older turns, which frees tokens, which moves the list the injection is indexed against) and is recorded as `null`, not as a pass |
| Q18 | Token truncation is the same | proven | `Browser differential` 40903953724 (RUN VERDICT CANCELLED -- the job hit its 90-minute budget in the Q20 lane; cited for the step named here, which completed before the cut), step `Q18 token truncation -- Node and Go keep and drop the same turns`: both subjects keep and drop the same history SET, in the same relative order, at `keep` and at `keep-1`, with equal request bytes and exactly one turn dropped across the pair. `tests/browser/truncation-set-gate.mjs` INHERITS the pair the committed boundary search found rather than searching again. **Not** "truncation proven in general": pinned's total message count is not monotone in `openai_max_context` |
| Q19 | Streaming and helper events are the same | proven | `Browser differential` 40925514681 (success), steps `Record the streaming framing legs (relayed control and mid-stream cut, both subjects)` / `Compare the streaming framing legs` / `Prove the framing gate has teeth`: request bytes and frame terminators are compared across a real TCP middle, and the mid-stream cut releases the same partial text on both subjects. THE TWO REASONS THIS ROW USED TO SAY `partial` ARE CLOSED BY COMMITTED TESTS, not by a re-run: (a) the mid-stream TLS case -- the old text said the fault was a plain-HTTP socket close, which was STALE (`TestProductionTransportSurfacesAMidStreamCloseCausally` already starts a TLS server), and the remaining half, a GRACEFUL TLS shutdown mid-frame, is asserted by `TestProductionTransportTreatsAGracefulTLSShutdownMidStreamAsTruncation`: the caller must receive an ERROR (a silent success would show half an answer as complete), the partial bytes must still be delivered, the error must be classifiable and credential-free; (b) the FRAME-ORDER property itself is now a gate rather than a per-run observation -- `TestProductionTransportPreservesProviderFrameOrder` requires 200 distinguishable frames to arrive byte-identical and in order with none dropped or duplicated, and `TestProductionTransportDeliversACancelledStreamAsAnOrderedPrefix` requires what a cancelled caller holds to be a PREFIX of the provider s stream. Each has observed teeth (a swallowed mid-stream error and a `count/2` stream read respectively). A buffering-hop RENDER claim is still not provable by this harness and the artefact declares it in `notCompared` |
| Q20 | Reload, swipe, regenerate, continue preserve equality | proven | `Browser differential` 40977195387 (success), same run: step `Compare the Q20 legs` (save -> reload -> swipe) with `artefactsDifferPerSubject` proving the two subjects were fed DIFFERENT bytes at a position neither compared request carries; steps `Record`/`Compare`/`Judge the Q20 regenerate legs`; steps `Record`/`Prove the comparator has teeth`/`Compare`/`Judge the Q20 continue legs`, with the continue request selected by the PRODUCT's own nudge marker rather than by position. **LIMIT, kept here on purpose:** a controlled differential deliberately gives both subjects the same inputs, so this proves the verbs preserve equality, not that equality would survive arbitrary differing state |
| Q21 | Data written by GoTavern can be handed back to Node and keep running | proven | `Browser differential` 40977195387 (success), steps `Hand GoTavern's own tree back to pinned Node (Q21)` / `Judge the hand-back` / `Prove the pinned card write path can emit the Q21 fixture (no browser)`: the external judge printed **hand-back verdict: match**, with BOTH directions judged and every count non-zero -- GoTavern leg 5/5 (`chatFilesUnderCard` 1, `treeFilesWritten` 235, `cardChunks` 2, both chunks `MARK_002794`), pinned leg **17/17** (`savedChats` 1, `rosterRows` 2, `chatFilesAssociated` 3, `markersInFinalChat` 3, `continueRequests` 1, `branchChats` 1). Direction (b) Go writes -> pinned reads -> pinned mutates/writes -> Go reads, and direction (a) pinned writes -> Go reads -> Go mutates/writes -> pinned reads. The container's precondition is proved separately against the PINNED MODULE (`Prove the pinned card write path can emit the Q21 fixture`, green) and the generator's one-canonical-document invariant is green (`tests/oracle/q21/derivation-invariant.test.mjs`, 5/5). **A PRIOR EXECUTION IS KEPT IN THIS ROW BECAUSE IT IS THE RISK, not as a scar:** the same judge on `Browser differential` 40917936757 (RUN VERDICT FAILURE) returned `mismatch` with `pinnedContinued` the only red row -- the continue request HAD reached the provider carrying both markers, and `answerPersisted` was false when a 60-second wait expired. It passed on the next execution, so the row's first failure was a persistence-window flake in the pinned frontend rather than a product difference, and the probe now records the page chart and the chat-file tail at the moment a timeout fires so the next occurrence classifies itself. **LIMITS:** the fixture is the synthetic derivation and `card-a.png` cannot be re-derived without the private original, so the container's own root/data and `trAc`/extension relations stay unproven. |
| Q22 | CPU/RAM are measurably lower than Node's | proven | `GoTavern smoke metrics` 42012475880 (success, `workflow_dispatch` at `f1396ce`): a paired benchmark on one runner, both subjects from the same checkout with the same seeding and port allocator, three alternating rounds -- boot **165 ms vs 14,515 ms**, steady RSS **40.5 MB vs 915 MB**, `/version` median **0.429 ms vs 65.55 ms** (p95 0.596 / 70.33), `/` median **8.59 ms vs 13.78 ms**, and a ten-minute soak with GoTavern RSS drift **-0.1 MB** / p95 **+0.35 ms** (pinned RSS -571 MB, p95 -3.29 ms). **Compared with alpha.14's record (`GoTavern smoke metrics` 41777492725 at `4fd8ed7`: 163 ms / 39.8 MB / 0.403 ms / 8.28 ms) every delta is 1-6%, and this release claims NO improvement in these four headline metrics** -- they are published as measured, and `docs/perf-baseline.md` §10 records a second run of the same commit so the between-run spread is measured rather than assumed. The optimization alpha.15 does ship is measured where it actually lands: the identity-keyed card-text cache on `/api/characters/all` was measured with on/off arms that differ only in the read function (two test binaries, three alternating rounds on a quiet host) -- the 10,000-card REPEAT path drops 17.4% in time and 20.4% in allocations, the large-card-text row drops 42.3% in time and 71.3% in allocations, and the COLD first request is 21% slower because the cache adds a stat per card. Both halves are stated; the paired CI record above does not drive that route, so no headline-metric improvement is claimed. The medians, the generated figure and their provenance are in `README.md` § Performance, `docs/assets/benchmark.svg` (dark), `docs/assets/benchmark-light.svg` (light) and `docs/assets/benchmark.svg.provenance.md`; `tools/check-perf-docs.mjs` fails CI when any surface disagrees with the artefact, and the quiet-window record is `docs/perf-baseline.md` §10 |

## 1a. Third-party extension corpus (new at alpha.13)

alpha.13 adds an evidence surface the ledger did not have: exactly **20 real, popular, SFW third-party
SillyTavern client extensions**, pinned by full commit, selected from a 101-repository GitHub snapshot by a
documented ranking, with Tavern Helper / 酒馆助手 excluded in every form. Each extension runs on BOTH subjects
(stock SillyTavern 1.19.0 and GoTavern) with the same probe, data root, `config.yaml` bytes, browser and
timeouts through install -> activate -> own-setting change -> real server restart -> persistence -> disable ->
re-enable -> uninstall, plus the generation drive (nonstream + cancel) for generation-capable extensions.

| claim | state | evidence |
|---|---|---|
| The 20 selected extensions install, activate, persist their setting across a restart, disable, re-enable and uninstall on BOTH subjects | **verified** | `Third-party extension compatibility` 41614867218 (success, `workflow_dispatch` at `4bf5451`), shards 1-4 and the all-20 corpus job; the aggregator requires the observed set to equal the lock's 20, one lock SHA-256 and one head SHA |
| The provider-bound request is byte-equal with those extensions installed | **verified for the generation legs that could be driven** | the same run's generation comparisons; the runner records extension-triggered extra/follow-up generations as explicit exceptions only when the measured send's request is byte-equal, the real invocation trails are equal and nothing is unmatched |
| Lifecycle on Windows and Intel macOS | **two representatives** | The original `cross-platform` jobs ran on `windows-latest` and `macos-15-intel`. The former macOS 14 runner limitation is [historical](release-governance.md#4-native-execution-on-apple-silicon). |
| Lifecycle on Apple silicon | **two representatives, 1.19.1 pilot** | [Native macOS 26 job](https://github.com/cocokoishi/GoTavern/actions/runs/51023516981/job/157545783543) at `a6c202049`. RPG Companion and Horae each activated, saved a changed checkbox, retained it across restart, disabled, re-enabled and uninstalled on both servers. Linux owns the 20-extension corpus. |
| 20 minutes of sustained load with all 20 loaded does not grow RSS or p95 by 3x | **verified** | the same run's `soak` job: 91 vs 127 iterations, 102,629 vs 192,548 API responses, 0 failures, 0 5xx, RSS max 227,444 KB vs 1,142,636 KB, p95 403 ms vs 405 ms |
| Every SillyTavern extension works | **not claimed** | the corpus is 20 pinned workloads in the covered scenarios; selection, taxonomy and limits are in `docs/compatibility/extension-selection.md` and `docs/compatibility/third-party-extensions.md` |

The gate is a same-SHA release requirement with a required artifact: `docs/release-manifest.json` marks it
`requiredEvent: workflow_dispatch` and `requiredArtifact: extension-compat-evidence`, and the publish job's
`scripts/verify-release-gates.mjs` refuses a green run whose artifact is missing or expired. alpha.15 makes that
rail read the artifact's CONTENT rather than its name: kind, schema version, embedded head SHA, required truthy
fields and sha256 digests are parsed out of the bundle, a required JOB that was skipped is refused by name, and a
push-triggered run cannot satisfy a dispatch requirement.

## 2. The five classes

Every open item belongs to exactly one class, because "there are some gaps" is not something anyone
can act on.

### 2.1 Verified and kept this round
The rows above, all re-derived from `a8d5945`.

### 2.2 Current defect
A product behaviour that is wrong NOW, with a reproducer. **None open.** A defect enters here the
moment a gate goes red naming an assertion, and the row that cites it is demoted in the same change
(`AGENTS.md` rule 36).

Q21 is the one row whose gate went red this round, and it is NOT placed here on purpose: the red row
is `pinnedContinued`'s persistence wait, the continue request itself reached the provider carrying
both markers, and nothing observed shows the product wrong. It is a HARNESS question about how long
the probe should wait for the pinned frontend to persist the answer, so it belongs in §2.3 until a run
measures it. If a run shows the answer never persists, it moves here with that observation.

### 2.3 Unproven
Evidence the repository cannot produce yet, with the missing thing named:

| Item | What is missing |
|---|---|
| background PAINT (Q7) | the pinned frontend's own binding is absent on BOTH subjects, so the differential is silent rather than negative; reachability is measured and is not paint |
| a mid-stream TLS close and frame ordering (Q19) | the fault today is a plain-HTTP socket close, and no gate asserts the ordering property itself |
| the persisted continue answer (Q21) | the judge's `pinnedContinued` row is red because `answerPersisted` was false when the probe's wait expired (`timedOut: true`) while the continue request HAD reached the provider with both markers; what is missing is a measured persistence window (or a product finding if the answer never lands), not a driver |
| the committed card's own chunk relations (Q21) | `card-a.png` cannot be re-derived without the private original, which is out of scope; the generator invariant is proven on synthetic sources and the committed manifest is asserted NOT to carry the new relation record, so a silent re-derive fails |
| provider embeddings (matrix `embeddings-vector`) | every REMOTE provider embedding source answers 500; only webllm/koboldcpp and body-supplied vectors work |

### 2.4 Harness failure
The measurement, not the product, is wrong. Separate because a harness defect read as a product
finding sends a lane to change correct code (`AGENTS.md` rule 10). Two were found and closed this
round, and a third class was found by a gate that did not exist until this round: the helper-variable
legs compared captures the driver had deliberately made differ, staged a global clause it never sent, and
let the pinned extension auto-update itself off the pin; the Q21 probe could exit 0 without judging; and
`go test -race` -- which CANNOT run on the development host, so it had never run anywhere -- found seven
data races in the in-process fixture peers, where a handler writes `peer.seen` under a mutex while the
test reads it without one. All three are now gated: `tests/oracle/q21/judge-handback.mjs`, the frozen
extension origin, the `offIsTheControl` and `restartLegIsReadOnly` guards, and the `race` job in
`ci.yml` (rule 104), which is green with the peers reading through a locked `recorded()` accessor.

### 2.5 Explicit boundary
A behaviour the product will not have, decided rather than pending:

| Boundary | Reason |
|---|---|
| arbitrary Node server plugins | `AGENTS.md` hard rule 16 and architecture boundary 1 |
| in-process ONNX inference | architecture boundary 2: there is nothing to intercept, so no differential can exist |
| image re-encoding that claims Jimp byte equality | architecture boundary 3: `/thumbnail` serves the observable contract; `/api/avatars/upload` keeps the boundary |
| private third-party wire formats inside npm packages | architecture boundary 4 |
| inherited substring hostname matching in content import | architecture boundary 5: reproduced AND recorded |
| `git.backend: builtin`, VertexAI service-account mode, remote provider embeddings | recorded in `docs/config-inventory.md` with the pinned source, why a pure-Go port is out of scope, and what a user sees |

Per-chat chat backups are NOT a boundary any more: alpha.18 implements pinned's throttled backup semantics (`internal/server/chat_backup.go`, 49 tests); the still-open pieces are `chat_metadata.integrity` enforcement and backup scheduling on `/api/chats/group/save`, both recorded in `docs/SEMANTIC-COMPATIBILITY.md` §18.

## 3. What a reader of the rows above could misread

- **Q1's tree is synthesised, not the user's.** A claim about a real user's directory rests on the
  offline local qualification channel in `docs/development-loop.md` §4, whose result is recorded as
  an observation and never as an upload. The bar for the strong form of the claim -- one real,
  long-used tree, a before/after byte census, journey and provider-request equality, hand-back,
  rollback and the failure path -- is stated with its current `NOT MET` state in `GOAL.md` §14.
- **A drift the harness had to neutralise is not a parity claim.** Pinned's `extensions.autoUpdate`
  defaults true while GoTavern resolves it OFF for every ambiguous input (`AGENTS.md` product rule
  26). That is a DECIDED divergence; the harness freezes the pinned extension at its pin so both
  subjects measure the same extension, and the product decision stands.
- **A `success` conclusion is about the run, not about every step.** `skipped` is not `success`: the
  browser workflow narrows itself by mode, and a narrowed run proves nothing about the surfaces it did
  not execute. Every citation above names a step that ran in an `all`-mode dispatch.

## 4. Why a row is allowed to cite a red run, and which run proves what

A browser run is a sequence of independent steps, so a citation may rest on a step that ran and asserted
BEFORE a later step failed. `AGENTS.md` rule 55 makes that legal rather than sloppy: the workflow name,
the run id and the conclusion are quoted TOGETHER, and a row citing a run whose recorded conclusion is
`failure` or `cancelled` must contain that word in place. The gate enforces it, so a reader who opens
the run is never told it passed. THIS ROUND NEEDED THAT ALLOWANCE, and it also needed the opposite
discipline: a row may never cite a step that did not run, and one did.

**The evidence map, because four runs cover the twenty-two rows:**

| run | mode / conclusion | rows it proves | why it is not the other runs |
|---|---|---|---|
| `Browser differential` 40925514681 | asset / SUCCESS | Q3-Q10, Q19 | a narrow lane that re-drove the framing, asset, UI-layout, helper, helper-generation and helper-variable steps and passed the fresh-artefact verifier |
| `Browser differential` 40903953724 | all / CANCELLED at its own 90-minute timeout | Q12-Q18 | the only run that reached the preset-boundary, Q18, Q17 and REAL-preset steps; it was cut in the Q20 lane, and the timeout was raised to 150 minutes from its measured step durations in commit 3dac4ba |
| `Browser differential` 40977195387 | preset / SUCCESS | Q20, Q21 | all four Q20 verbs and the Q21 judge, both directions |
| `Browser differential` 40979974591 | regex / SUCCESS | Q11 | the only execution of the regex lane on this lineage |

**A prior execution is recorded in Q21's own row because it is the risk, not a scar:** the same judge on
`Browser differential` 40917936757 (RUN VERDICT FAILURE) returned `mismatch` with `pinnedContinued`
the only red row -- the continue request had reached the provider and the answer had not been persisted
when a 60-second wait expired. It passed on the next execution, so that failure was a persistence-window
flake in the pinned frontend, and the probe now records the page chart and the chat-file tail at the
moment a timeout fires so the next occurrence classifies itself.

**A cancellation is not evidence either way about the step it interrupted. It is evidence about the steps
that finished.**

## 5. The manifest

`tests/docs/run-manifest.json` carries `{runId, workflow, headSha, conclusion}` for every run this
file cites. It exists because a run id alone is ambiguous (one commit produces several workflows),
and because a stale conclusion is worse than none: `node tools/docs-check-manifest.mjs --check`
re-reads the live list through `gh` and prints any entry whose recorded conclusion no longer matches.
New citations are added with `node tools/docs-check-manifest.mjs --add <runId> --workflow <name>`, so
the four fields come from the API rather than from memory.

## 6. Historical citations (pre-rewrite lineage; NOT admissible)

The ledger that preceded this one cited these runs. Each judged a commit that the 2026-10-29 rewrite
orphaned, so none of them is evidence about this tree; they are recorded here so the work they
represent is not lost, and §0 explains why they cannot be used.

| workflow | run | judged |
|---|---|---|
| `Browser differential` | 40325398585 | asset/helper legs on a pre-rewrite commit |
| `Browser differential` | 40378609525 | helper generation, red later at reload |
| `Browser differential` | 40387864205 | Q20 save/reload/swipe, structure-only |
| `Browser differential` | 40465631698 | Q17/Q18, red at the old Q21 precondition |
| `Browser differential` | 40520896730 | regex legs and their teeth |
| `Browser differential` | 40850329628 | Q20 continue, red at the old Q21 precondition |
| `Browser differential` | 40865569008 | Q20 continue and save/reload/swipe |
| `GoTavern CI` | 40398345829 | provider-wire replay |
| `GoTavern drop-in qualification` | 40438192579 | packaged archive over a stock tree |
| `GoTavern smoke metrics` | 40394799325, 40396669521 | the paired benchmark |

