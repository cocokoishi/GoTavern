# AGENTS.md

GoTavern is a **release-grade drop-in replacement for the SillyTavern server/backend**, not a new frontend and not a partial clone. Read `ARCHITECTURE.md` and `docs/SEMANTIC-COMPATIBILITY.md` before implementation.

## Hard rules

1. **Baseline:** use this checkout’s [upstream version](upstream/SILLYTAVERN_VERSION) and [commit](upstream/SILLYTAVERN_COMMIT) together. A baseline bump requires its own commit with pinned-source evidence for each observable it changes. Preserve older captures under their original pin.
2. **Upstream is the oracle.** Read pinned source and/or probe pinned Node behavior. Never invent routes, defaults, errors, startup effects or provider transforms from memory.
3. **Do not rewrite the frontend.** Pinned `public/**` stays byte-identical; upstream-generated browser assets are built by the pinned upstream build process.
4. **Embed the full fresh-install contract.** `default/**` content/scaffold/config inputs are compatibility assets too, not optional examples.
5. **Production users need no Go or Node.** Stable releases must be prebuilt. Node/npm are allowed only in development/CI/reference builds.
6. **Release UX is product behavior.** Fresh install, update, migration, rollback, manual release download and Docker paths must be tested.
7. **HTTP parity alone is insufficient.** Compare browser HTTP, startup/config mutations, disk state, provider-wire requests, stream/cancel behavior and browser events/state where relevant.
8. **“It can chat” proves almost nothing.** Complex presets must produce equivalent final provider requests, including message order/roles, world info, stops, token limits, tools/schema, reasoning and custom provider options.
9. **Tokenization must be exact where marked compatible.** Context-boundary tests are mandatory.
10. **Use SillyTavern data directly.** No private canonical DB/schema for characters, chats, settings, users, worlds, presets, secrets or extensions.
11. **Preserve unknown fields** unless the upstream operation itself replaces them.
12. **Sensitive writes are locked and atomic.** No in-place JSON/JSONL/card corruption risk.
13. **Startup behavior is compatibility behavior.** Reproduce config creation/key migration/default insertion, directory creation, content seeding and other pinned startup mutations. Do not assume `config.yaml` is read-only once a runtime is started.
14. **Copy migration source is read-only.** This is separate from normal startup behavior. Never mutate the source installation during migration.
15. **Frontend extensions are first-class.** Pinned Tavern Helper is a deep semantic E2E probe, not merely a load test. LittleWhiteBox standard-SillyTavern-API workflows must pass.
16. **Arbitrary Node server plugins are the sole explicit ecosystem exclusion.** Do not emulate or fake plugin endpoints. If an extension feature requires one, report that boundary explicitly.
17. **Do not hijack `/version`.** It remains a SillyTavern compatibility endpoint. Put GoTavern build identity in `gotavern version` / a separate GoTavern namespace.
18. **No fake compatibility.** Missing/different behavior is `partial`, `unsupported` or `not implemented`; never fabricate success.
19. **Keep `main` buildable/runnable.** Commit by coherent contract/module.

## Required workflow

For each endpoint/startup/config/provider behavior:

1. Find its complete upstream call path.
2. Read helpers/middleware/storage/provider transforms that affect observations.
3. Update the relevant inventory.
4. Add a Node-reference differential test before or with implementation.
5. Implement the Go behavior.
6. Compare all applicable observer surfaces:
   - browser -> server request/response;
   - server -> provider request;
   - provider stream/error -> browser;
   - filesystem/startup side effects;
   - browser event/final state.
7. Add Node->Go->Node round trips for persistent data.
8. Update `docs/compat-matrix.md`.
9. Let CI run formatting/tests/build. The Linux CI result is the gate (see "Working mode" below): a local
   green is not the gate, and a local red on this host can be a CRLF or host-path artefact rather than a
   defect — exclude the two measured host artefacts before writing a finding. Running the suite locally to
   reproduce or triage is allowed; reporting a local green as a CI verdict is not.

If uncertain, write a probe. Do not guess.

## Verification methods

These are rules for how to verify, not what to verify. They come from real failures on this
project, several of which produced a green result that proved nothing. They apply to every
domain.

1. **A mutation run must use `go test -count=1`, and it runs in GitHub Actions.** Go's test cache answers
   `ok ... (cached)` for a test whose inputs have not changed, so a mutation that alters a constant can
   appear to be caught, or appear to be missed, without the test ever executing. Mutation evidence is a
   row in the commit message naming what was changed, the assertion that went red, and the restored
   green — produced by a run, never by reasoning about a run.
2. **Revert an untracked file with a file copy, never with git.** `git checkout -- <path>` on an
   untracked path exits successfully and does nothing. A mutation that was never reverted stays
   in the tree, poisons every later result for an invisible reason, and can be copied into the
   backup you would restore from.
3. **A surviving mutation means the oracle and the implementation are both suspects.** Before
   "fixing" the implementation, check whether the assertion could fail at all. Survivors have
   repeatedly turned out to be oracle gaps — a value that could not cross a boundary, a case
   where two behaviours are indistinguishable — and treating them as implementation bugs leads
   to changing correct code.
4. **Take expectations from an oracle, not from a derivation.** A hand-derived expectation
   records your understanding of the upstream behaviour, not the behaviour. Where a reference
   implementation or a recorded capture exists, it wins. WHERE NO ORACLE CAN EXIST, say so and label
   the test as a derivation rather than dressing it up: the `/api/content/importUUID` UUID-shape
   classifier cannot be probed, because every non-AICC shape performs a fetch on the pinned server,
   so a recorded "501" would be an oracle for behaviour that never ran. It is a source-derived table
   test against the pinned predicates, labelled as such in its row, and the route's OBSERVABLE
   behaviour (501 plus zero outbound requests) is pinned separately. That split — derivation for the
   internal decision, oracle for the observable — is the honest shape when only half is reachable.
5. **Verify committed bytes, not working-tree bytes.** `git archive HEAD` plus blob digests. A
   clean `git diff` does not mean the committed bytes are the recorded ones, and it does not
   mean the working tree matches them. This project has already shipped 626 of 792 vendored
   assets with the wrong line endings while the manifest was self-consistent with the wrong
   bytes and therefore passed.
6. **Check `git log origin/main..HEAD` before reporting.** An unpushed commit is not durable and
   CI has never seen it.
7. **Never let a step that appears to have happened stand unverified.** Assertions that cannot
   fail, reverts that silently no-op, cached test results and probes that never ran are all the
   same failure: evidence that reads as proof but cannot fail. Where a fixture cannot
   discriminate, make the test refuse to run rather than pass vacuously. THE SAME APPLIES TO A
   CAPABILITY: an additive change can be verified as harmless and still be the WRONG capability. The
   probe library gained writeConfig/restoreConfig for a config-driven branch, and it passed every
   additive test -- byte-clean, host-side only, two probes re-recording byte-identically, no fixture
   moved -- and was still insufficient, because the pinned server parses config.yaml at STARTUP and a
   running process never re-reads it. The assertion failed with the pinned value named ("actual: 1,
   expected: 2" messages), which is what caught it: additivity answers "does this break anything?" and
   not "does this achieve the purpose?". Prove a capability REACHES the behaviour it was built for
   before building anything on it, and prefer the design that REMOVES a hazard over one that manages it
   -- the boot-time override that replaced the file write also removed the restore, the isolation
   assertion and the ordering constraint, because there was no shared mutable state left to isolate.
8. **A non-zero exit in a PowerShell pipeline may be manufactured by stderr.** When a native
   command writes to stderr and its output is piped or redirected, PowerShell can raise
   `NativeCommandError` and surface a non-zero status even though the command succeeded. Confirm
   a suspected failure by redirecting to a file and reading the command's own exit code, not by
   trusting the pipeline's. The same caution applies to any wrapper that re-derives a status from
   captured text rather than propagating the process status.
9. **A file that is "readable" may still be corrupt.** Writing a file containing non-ASCII text
   through a shell whose default encoding is not UTF-8 produces bytes that fail a strict UTF-8
   decode; most decoders replace the invalid bytes silently, so nothing complains until an editor
   refuses to open the file. Decode generated documents strictly and fail on replacement
   characters, and pass an explicit encoding whenever a shell writes non-ASCII content. This is
   the same failure as the CRLF vendored assets: the artefact looked correct while its bytes were
   not, and every reader that tolerated the damage hid it. THE SAME APPLIES TO A SOURCE LITERAL, AND THE
   FIXTURE CAN HIDE IT: `probe-sd-routes.mjs` held the CP1252 decode of A-umlaut's UTF-8 bytes as a
   scenario's filename (`C3 83 E2 80 9E` on disk instead of `C3 84`). The Windows fixture had been
   recorded while the literal was correct, the literal was corrupted afterwards by a file write with
   the wrong encoding, and no Windows re-record followed -- so a STALE-BUT-CORRECT fixture agreed with
   a corrupt source and hid the defect, while only the Linux gate, which re-records everything, could
   see it. Two consequences: a fixture that agrees with a corrupt source is "readable but corrupt"
   rather than a passing test, so a Windows recording is NOT evidence for a scenario whose input
   changed afterwards; and when repairing such a file, write the BYTES rather than re-encoding the
   whole file, because a whole-file re-encode is how the corruption arrives. A non-ASCII input is what
   exercises this class -- an ASCII-only fixture passes on both hosts -- and a sweep for the CP1252
   signature (`C3 83`, `E2 80 9E`) across the probe sources is the check that finds others.
10. **"No failure reported, but the expected outcome did not happen" is a probe-faithfulness
   alarm, not a product finding.** A driver that reports the absence of an outcome while
   reporting no error is usually driving the subject in a way a user cannot, and the subject is
   short-circuiting on a guard the driver never satisfied. Before concluding the subject is
   broken, assert the driver reached the state a real caller reaches — for a browser probe, that
   means the same entry path, the same preconditions, and an explicit check that the subject is
   not already mid-operation. A `false` accompanied by a named failing request is a product
   finding; a `false` accompanied by nothing is a probe defect until proven otherwise. There is a
   third case: when the product ITSELF cannot reach the state the driver needs — because a fresh
   install is missing the data a user would have — the driver is faithful and the finding is a
   product one that merely presents as a probe defect. Distinguish the cases by asking whether a
   real user, starting from the same state, could reach the outcome at all. The inverse error also
   occurs and produced two runs of a phantom defect: a driver whose precondition is STRICTER than
   the product's own gate rejects a legitimate state and blames the product. Derive preconditions
   from the subject's actual gate — the flag the subject itself checks, read from its source — not
   from a state that merely sounds right.
11. **A truncated or filtered listing cannot support a claim of absence.** `Select-Object -First N`,
   `head`, `--depth`, a grep limit or any other bounded output answers "what is in the first N",
   not "what exists". Before concluding that a file, directory or field is missing, query for that
   specific thing and let the query succeed or fail on its own — count it, filter for its path, or
   test it directly. A negative finding drawn from bounded output is the most dangerous kind of
   error this list covers, because it arrives looking like a measurement and is then quoted as
   evidence; it has already produced one false claim that propagated into a project rule. THE SAME APPLIES TO
   VERIFYING A SPECIFICATION: checking its ENUMERATED items is not checking the artefact. A handover
   spec for `/api/sd/comfy/generate` listed five numbered behaviours and a separate sentence claiming
   that only the initial prompt fetch carried an abort `signal`; the five behaviours were verified line
   by line and the sentence was skipped, and the sentence was the one that was WRONG -- no fetch in that
   handler is signal-bound at all, so the abort controller is a no-op. Verify every CLAIM, not only the
   items that happen to be numbered, and when a spec mixes verified behaviour with asserted mechanism,
   treat the mechanism as unverified until it has been read too.
12. **An artefact derived from a file inherits that file's defects, including an invisible BOM.**
   PowerShell's `Set-Content -Encoding utf8` writes a byte-order mark, so a commit message written
   that way starts with U+FEFF. Ten published subjects in this repository carry one, all of them
   rule-recording commits produced that way, and nobody noticed for months because a BOM renders as
   nothing. Write generated text with
   `[System.IO.File]::WriteAllText(path, text, (New-Object System.Text.UTF8Encoding($false)))`, and
   assert the FIRST byte of anything you generate — not just that it decodes strictly, because a BOM
   decodes perfectly. The check itself is the second trap: `git log -1 --format=%s` piped into
   PowerShell has the BOM at the START of the stream, where the decoder consumes it as a stream
   marker and silently drops it, so a per-commit loop reports zero. Prefix another field
   (`--format="%H%x09%s"`) so the BOM can never land at stream start, and verify the check can
   report a known instance before trusting a negative. The same reasoning applies to any evidence
   file: verify the bytes you produced, not the readability of the bytes you produced. A shell
   redirection is the same trap in a different costume: PowerShell `>` writes UTF-16LE, so
   `git show HEAD:file > file` restored a workflow as a binary blob that YAML still parsed and CI
   still ran, while git reported it as binary and every ordinary tool refused it. Write recovered
   text with `[System.IO.File]::WriteAllText(path, text, UTF8Encoding($false))`, and check the
   first bytes plus whether git says "Bin" afterwards.
13. **A process query that contains its own search text matches itself.** `Get-CimInstance` and `ps`
   read the full command line, and a shell command's own text is part of the command line of the
   wrapper that runs it. Searching for `codex` or `server.js` therefore flags the shell that is
   doing the searching, and the visible result -- "one process found", with a PID that changes on
   every query -- looks exactly like a genuine leftover process. It produced two false findings in
   one session and a kill attempt aimed at the harness's own runner, which aborted the tool call.
   Build the needle at runtime (`'server' + [char]46 + 'js'`), or exclude the wrapper by name, and
   treat a *changing* PID as proof the match is the query itself rather than a stable long-lived
   process. The same reasoning applies to log and repository searches for a term that appears in the
   command you are running.
14. **A probe must not be able to reach the live network, and "I replaced the HTTP client"
   is not the same claim as "no request left this process."** The Horde probe replaced the
   pinned server's `node-fetch` module and still reached the REAL `aihorde.net`, because the
   `@zeldafan0225/ai_horde` SDK calls the GLOBAL `fetch`. The run did not fail: it recorded
   live third-party data into a fixture that would have been committed and replayed as
   evidence, and only the `sd-models` passthrough assertion exposed it because the "recorded"
   payload turned out to be the live model list. Replace EVERY egress path — the module, the
   global `fetch`, and any SDK client — and make the assertion say the peer received exactly
   the requests the fixture claims, so a request that escapes is visible as a missing request
   rather than as plausible data. Prefer a probe that would error without the peer over one
   that would silently succeed without it.
15. **An encoding assertion is vacuous unless the input carries the characters that would be
   mis-encoded.** A mutation that replaced `encodeURIComponent(prompt)` with the raw prompt survived,
   because the transport re-encodes a SPACE in the request target: the peer received `a%20tree`
   either way, so the fixture could not tell the two implementations apart. Adding a prompt with
   reserved characters (`a/b?c&d=e#f%20g` -> `a%2Fb%3Fc%26d%3De%23f%2520g`) made the difference
   visible at the peer and the mutation died. This generalises: any assertion about escaping,
   normalisation, truncation or quoting needs an input that actually exercises the transformation,
   or it passes for the wrong reason. The test for this class is always the same question — "what
   input would make this assertion fail?" — and if no such input exists in the fixture, the
   assertion is decoration. THE SAME APPLIES TO THE HARNESS'S OWN VIEW OF A URL: the caption-image
   replay re-anchored each mock rule on `recorded.URL.Path`, which is the DECODED path, so the
   workers_ai account id `acc%2Fone%3Fx%3D1` became `acc/one?x=1`, the rule no longer matched the
   request the peer had actually received, and the failure looked like a product defect while the Go
   side was sending the correct escaped target. Use `EscapedPath()` wherever a harness matches or
   records a URL it did not build itself, because the decoded form has already thrown away the
   distinction the fixture exists to preserve.
16. **A fixture whose steps share state is ORDERED DATA, not a keyed map.** The sprite-upload
   fixture first keyed its steps by name and the replay iterated them sorted; because every step
   mutates one shared user tree, sorting desynchronised every subsequent tree snapshot and made the
   whole-tree assertions meaningless while still passing. Store dependent steps as an ARRAY and
   iterate them in recorded order, and let the replay refuse a fixture whose required step shapes are
   missing. The same applies to any recorded sequence where step N's observable depends on step N-1:
   users, chats, avatars, secrets migration, workflow CRUD.
17. **An unimplemented branch must be distinguishable from a refused one.** `/api/content` import
   refuses an unknown host with 404 as a POLICY decision, and the branch's whole value is that a
   404 means "the operator's whitelist said no". Answering 404 for a provider branch that simply is
   not implemented would make that assertion unfalsifiable: a test would see the same status for
   "correctly refused" and "not written yet". Those branches answer 501 instead, so the refusal
   stays meaningful and the gap stays visible. Apply the same split anywhere a route has both a
   policy refusal and unimplemented paths, and assert the number of outbound requests (zero for a
   refusal) rather than only the status.

18. **A field classified `shape` must not record the observed value, and an unstable value must not
    survive in any field that is compared.** Classify from a host-INDEPENDENT property of the scenario,
    never by comparing two values that happen to differ on one host; record `null` for a shape field,
    null its DERIVED fields too, and search the whole fixture for an unstable value that also sits
    inside a compared body, header or target. Never widen a drain window to make a race look stable.
    Sweep every fixture for host-specific strings, case-sensitively. The four measurements behind this
    -- a `shape` error page that still recorded its body, two routes that race on arrival order, a seed
    that also lived inside the request body, and the case-insensitive `/Users/` phantom -- are in
    [`docs/fixture-shape-and-instability.md`](docs/fixture-shape-and-instability.md).

19. **A `go test -run` filter that matches nothing reports `ok`, which reads as success.** The real
   name of the sd-routes guard is `TestPinnedNodeSDRoutes`; `-run TestSD` does not match it, and Go
   answers `ok ... [no tests to run]` with exit status 0. Every green reported for that fixture under
   a `TestSD` filter was therefore vacuous for the one test that matters, and it was caught only
   because a mutation appeared to survive -- the mutation had never executed. Run the EXACT test name
   (or a prefix that provably matches), and confirm the test actually ran: `-v` shows `=== RUN`, and
   a test that logs a measurement (like the host-derived count) proves its own execution. This is
   rule 7 in a new costume: a green that cannot fail. The same caution applies to any filter used
   before a commit, including mine.

20. **The outbound stub selects a rule by SUBSTRING of the request URL, so overlapping shapes need
   `times` and longest-path-first ordering.** `selectRule` does `href.includes(candidate.match)` and
   returns the FIRST contained match, so a rule matching `/v1/videos` also matches `/v1/videos/{id}`
   and `/v1/videos/{id}/content`. Without a `times` bound, the create rule answered the POLL as well,
   the loop polled the create answer forever, and the probe hung -- a harness defect presenting as a
   product hang, which is the most expensive way for it to present. Two consequences to apply before
   writing any probe whose shapes share a path prefix: give the earlier shape a `times` bound so it
   stops answering, and list the LONGER path FIRST (`/content` ahead of the poll rule, or the poll
   rule swallows the content request and returns JSON where bytes are expected). This is the
   ordered-steps rule (16) applied to the harness itself rather than to the fixture's data. Related:
   a probe must fail by NAMING itself -- per-scenario timeout plus the scenario name and the mocks it
   was served -- because a bare `TimeoutError` cost a full turn to localise while the same defect with
   diagnostics was fixed in one run.

   THE ORDERING DISCIPLINE APPLIES TO ANY CONSUMER OF A RECORDED MOCK LIST, NOT ONLY TO THE PROBE. A
   replay peer that serves mocks by REQUEST ORDER while the fixture's list is ordered for the
   substring matcher will serve the wrong mock to the wrong shape -- the OpenAI video replay gave the
   poll the content mock exactly that way, which is the probe-hang defect one layer over. A consumer
   that does not reproduce the producer's matching semantics is a second place the same bug can live,
   so the replay peer must implement the same substring and times selection the stub does.

   Do not add an exact-path match option to `tools/lib` on
   initiative; it is a lib change and carries the `pipe()` discipline: every outbound probe must
   re-record byte-identically before it is committed.

## Differential-testing doctrine (what the oracle is allowed to claim)

These are the constraints that make a green mean something. They are not style preferences: each one
exists because its inverse has already produced a passing test that proved nothing on this project.

1. **Upstream is the oracle, and a difference is answered in a fixed order.** `pinned capture` →
   verify the probe is faithful → verify the fixture is DISCRIMINATING → verify the comparator/gate has
   teeth → only then ask whether the Go implementation is wrong. Never start at the last step. If the
   fixture cannot distinguish two behaviours, it is not evidence for either.
2. **Provider-wire stays byte-oriented.** The contract is `bodySha256`, `bodyLength`, the raw request
   target, the method and the recorded headers. FORBIDDEN, because each makes two different requests
   compare equal: canonicalising JSON, parsing then re-marshalling, ignoring member order, dropping
   unknown headers, dropping members that "look irrelevant", replacing the raw body with a semantic
   struct comparison. A genuinely nondeterministic field may be narrow-normalised only with its
   field/path, the reason, and the upstream source or probe evidence written down beside it. Global
   rules ("ignore timestamps/headers") are forbidden.
3. **Subject and oracle must never share an expectation.** Allowed to share: process lifecycle, port
   allocation, scratch directories, HTTP/SSE utilities, browser-driving mechanics, a source's driver
   metadata ("how to get the request to the recording peer"), fixture parsing, reporting, and
   impact-selection machinery. Forbidden to share: the expected provider body, the expected response
   mapping, the expected message transform, the expected source-specific output, the expected
   status/error shape. If implementation and test read the same definition, both can be wrong and the
   run is still green.
4. **Every gate has teeth, and the teeth are demonstrated.** After adding or changing a gate, mutate the
   thing it guards, show the exact assertion name that went red, restore, show green. "The command
   exited 0" is not evidence. Go mutations run in CI with `-count=1`.
5. **A verdict is a taxonomy, not a boolean.** Internally every differential observation is one of:
   `match`, `mismatch`, `not-observed`, `pinned-unreachable`, `decided-exclusion`, `harness-error`,
   `candidate-error`, `nondeterministic-oracle`. In particular a browser leg that produced no provider
   request, no page error and no failed HTTP request is a HARNESS-FAITHFULNESS ALARM first; it is not
   permission to declare the product broken.
6. **No live network, from any egress path.** Not just the module the pinned server imports: the global
   `fetch`, an SDK's internal transport, native `http`/`https`, redirects, a dynamically constructed
   host. Each provider probe must be able to show that the peer received exactly the requests the
   fixture claims; a request that escapes must appear as a MISSING request or a forbidden-egress
   failure, never as plausible recorded data.
7. **Coverage is computed, never prose.** The P/E/streaming/cancellation/preset matrix comes from
   committed fixtures and artefacts, explicit decided exclusions, or explicit pinned-unreachable
   explanations. `N/A` is not a pass, and a source is never "supported because the registry lists it" —
   the product registry and the pinned-derived coverage are cross-checked, and neither proves the other.
8. **Narrowing reduces cost, never strength.** A probe that did not run is unverified, not
   verified-equal; the scheduled full sweep is the only run whose green covers the whole oracle.
9. **Never turn red into green by re-recording.** Re-record only when the OBSERVATION legitimately
   changed, and say which upstream behaviour changed and why. "The fixture moved, so I moved the fixture"
   is the failure this rule exists to forbid.
10. **Refactor only where a real drift or false green has already happened.** Two vertical slices are in
    scope: the Oracle infrastructure and the chat-completion/provider differential. Extract a helper only
    when at least two real callers share semantics that a differential has proven identical. Do not
    replace `orderedNodeJSON` with maps, do not rewrite stable probes wholesale, do not build a universal
    provider framework, and do not touch storage, the frontend or endpoint packages that are already at
    parity.
11. **A giant file may not grow a new source branch.** The source list lives in the driver catalogue
    only; the generation driver, the streaming driver, the comparators and the verifier entrypoint must
    not each keep one; artefact coverage reconciles against the catalogue automatically; a
    source-specific assertion registers at an explicit extension point. A new provider is a descriptor
    plus an artefact plus, if genuinely special, a named hook.
12. **A stage report carries numbers, computed from the tree, never copied from a document.**
    HEAD sha, changed files, probe declaration count, fixture count, provider-wire source and scenario
    counts, E/streaming/cancellation counts, preset-E2E coverage, how many probes this run actually
    executed, single-vs-double policy, pinned-boot count, the slowest probes, mutation verdict, the CI run
    id, and the remaining OPEN gaps. An older HANDOFF number is not a measurement.

## Architecture boundaries that are decided, not pending

1. **Arbitrary Node server plugins are the sole explicit ecosystem exclusion** — see hard rule 16.
   Do not emulate or fake their endpoints.
2. **Local in-process ML inference is the second explicit exclusion, and it is not a probe gap.**
   `/api/extra/{caption,classify,classify/labels}`, `/api/speech/{recognize,synthesize}` and the
   local embedding sources inside `/api/vector/*` call `getPipeline()` in `src/transformers.js`,
   which loads an ONNX model through `sillytavern-transformers` and runs it **inside the server**
   (`env.backends.onnx.wasm`). There is no outbound HTTP to replace with a controlled peer, so no
   differential can exist for them at all. They stay `not implemented` with that reason. Serving them
   would mean adopting an ONNX runtime, which contradicts the `CGO_ENABLED=0` distribution rule, so
   it is a product decision that must be made explicitly and recorded here — never absorbed silently
   into a `partial` row. FAKE FIXTURES FOR THESE ARE FORBIDDEN: a recorded "response" would be
   evidence for a behaviour that was never executed.
3. **Image re-encoding is a codec decision, not a test gap — and BOTH of the two routes now have a recorded
   decision; the second one was still OPEN when this entry was first written, and the decision that closed it is
   in the bullet below. Read this entry with `internal/server/thumbnails.go:1-38` and `ARCHITECTURE.md` §35.2,
   which is where the decisions are recorded.**
   - **`/thumbnail/<computed>`: IMPLEMENTED, and it was a P0 rather than a boundary.** This entry used to
     present it as an undecided codec question whose 404s were *"THIS BOUNDARY rather than missing work"*, and
     that second half was wrong in a way a user could see. `public/script.js`'s `getThumbnailUrl` is what
     renders the character list (`buildAvatarList`), EVERY chat-message avatar in both directions, group
     collages, the persona list and the background gallery tiles, and it has no `onerror` fallback — so while
     the route answered 404 every one of those images was a broken image. Worse, the frontend PERSISTS
     `mes.force_avatar` as a literal `/thumbnail` URL inside the chat `.jsonl`, so a chat written under pinned
     Node carries the URL into a GoTavern session and the defect cannot be worked around client-side. Rule 45
     is the lesson: a boundary may not justify an absence a user can see, and when a boundary is recorded the
     SAME change must record what the user sees because of it. **The decision, recorded here:** serve a REAL
     thumbnail from a pure-Go codec, and gate the OBSERVABLE — status, MIME, decodability, dimensions, cache
     behaviour — never byte equality with Jimp. The branch order in `thumbnails.go` is pinned's own order and
     is the contract; the MIME/original-name mismatch it reproduces is deliberate.
   - **`/api/avatars/upload`: DECIDED 2026-10-29 — the pure-Go codec serves it, and the claim is the
     OBSERVABLE, not byte equality with Jimp.** The question this entry used to leave OPEN was whether a Go
     implementation may legitimately answer a route whose stored file IS the Jimp output. The recorded answer is
     yes, on the same terms as `/thumbnail`, because the pinned contract is a TRANSFORMATION rather than an
     encoder identity: `src/endpoints/characters.js:283-306` (`applyAvatarCropResize`) crops when
     `x/y/width/height` are all numbers, sets the final box to `AVATAR_WIDTH x AVATAR_HEIGHT` (512x768,
     `src/constants.js:358-359`) when `crop.want_resize` is truthy and to `crop.width x crop.height` otherwise,
     covers to that box, then encodes PNG (`JimpMime.png`). All of that is observable without Jimp: the stored
     file's dimensions, the geometry of what lands in it, and that it is a PNG. Jimp's BYTES are not claimed
     and nothing may fake them. The gates are `TestPersonaAvatarUploadWantResizeProducesThePinnedAvatarBox`
     (the 512x768 branch, previously uncovered), `TestPersonaAvatarUploadCoversInsteadOfStretching` (a source
     with black side borders whose borders must be CROPPED AWAY; a stretch produces the same dimensions, so
     the discriminator is the edge pixel, not the size) and
     `TestPersonaAvatarUploadStoresAPNGWhateverWasUploaded` (a JPEG upload lands as PNG bytes). Teeth observed:
     replacing `cover`'s scale-to-cover with a direct resize turns the geometry test red with "the outer border
     of the source is VISIBLE, so the image was STRETCHED instead of cover-cropped". The route also KEEPS
     pinned's inherited behaviour instead of tidying it: the multer temp file is left behind on a refusal
     (`avatars.js:59` has no cleanup in that branch), and an explicit `overwrite_name` is stored exactly as
     typed, extension included.
4. **A behaviour implemented inside a dependency is not ported unless a user requirement forces it.**
   `/api/google/generate-voice` runs a private Google `batchexecute` protocol that lives in the
   `google-translate-api-x` package; `/api/translate/{google,bing}` are the same class. This is NOT
   a pinnability problem -- the package calls the global `fetch`, so a controlled peer captures the
   URL, form body and response and an oracle is entirely possible. The objection is OWNERSHIP: we
   would own a copy of an undocumented private protocol and track that package's changes forever,
   to buy one route, while the project's promise is parity with the SillyTavern SERVER rather than
   with its dependencies. Contrast the Horde SDK, which IS ported: there the pinned endpoint code
   owns the request shaping and only the sockets belong to the SDK. The distinction to apply is
   "is the wire format written in the pinned server's source, or in a package it imports".
   These routes stay `not implemented` with that reason, in their own rows, and the decision is
   REVERSIBLE: a user requirement turns it into an explicit product decision with a stated cost,
   rather than a rediscovery.
5. **Inherited security weaknesses are reproduced AND recorded, never silently fixed or silently
   copied.** Content import (`/api/content/importURL` and `/importUUID`) classifies a provider with
   substring matching on the parsed hostname — `host.includes('chub.ai')`, `host.includes('janitorai')`
   and so on — so a hostname such as `chub.ai.attacker.example` passes `isChub` and is treated as
   chub. Only the generic branch is an exact `whitelistImportDomains` membership check; the provider
   branches are not. A drop-in replacement must reproduce this, because "safer but different" breaks
   parity claims just as badly as "different and worse". It must therefore be stated in the compat
   row as a known inherited property, so an operator can see what they are inheriting rather than
   discovering it. Any deliberate hardening is a separate, visible product decision that changes the
   compatibility claim.
6. Consequence for the coverage claim: the reachable ceiling is the route count MINUS these routes.
   Report the exclusion count alongside the coverage numbers rather than implying 339/339 is
   attainable.

## Working mode: CI-first, branch-merge, no pull requests

**The host description that used to open this section was wrong, and it is replaced (measured 2026-10-29).**
It said "the development host is weak ... the host does not run heavy work at all", and everything that
compiled, booted, drove a browser or ran a suite had to happen in GitHub Actions. That was never a
measurement, and it cost real work: a lane reported a false blocker ("Phase 1 cannot run locally") which
was traced to six path and invocation errors rather than to the machine (`docs/phase1-audit.md` §8).

What is actually present here, measured rather than assumed:

| fact | measurement |
|---|---|
| Go | `go1.27.0 windows/arm64` |
| Node / npm | `v24.19.0` / `11.17.0` |
| `go build ./...` | **20.7 s** cold; 8.4 s for the two browser-differential binaries |
| `go test ./...` | **434 s** (7 min 14 s) over 30 packages |
| Playwright | `@playwright/test` 1.56.1 in `tests/browser/node_modules`, chromium downloaded |
| pinned oracle | `../SillyTavern`, at exactly `06bde939fb1e9c4c8d8641d810f0a916b5bce127` |
| browser differential | runs END TO END locally: both legs plus the comparator |

So the rule is no longer "run nothing". It is:

- **CI remains the gate and a local green is still not the gate.** A claim cites a Linux run; a Windows
  result is Layer A evidence and must be labelled as such (rules 23, 61). What is forbidden is
  *reporting* a local green as a CI verdict, never *obtaining* one.
- **Running the local suite is allowed and expected** when it answers a question: reproducing a reported
  red, proving a comparator has teeth, or triaging a failure before spending a CI run.
- **A local red is a hypothesis, not a defect, and two host artefacts must be excluded first** — each
  measured, each capable of producing a confident false finding:
  - `gofmt -l` flags **173 files** repo-wide because `core.autocrlf=true` checks the tree out as CRLF
    while gofmt wants LF. Verify formatting on an LF-normalised copy of the file you changed, never on
    the working tree.
  - The proxy tests were red here for a Windows-only reason: an environment-variable NAME is
    case-insensitive, so `os.Unsetenv("https_proxy")` deletes `HTTPS_PROXY`. Both were TEST defects, not
    product defects, and they presented as product findings ("timeout waiting for provider 192.0.2.1:…
    to answer", "HTTPS_PROXY is not being applied"). Diagnosed and fixed in
    `internal/outbound/proxytest` and `tests/egressguard`; see `docs/local-red-triage.md`.
- **No CI job runs the Go suite on Windows**, so a Windows-only PRODUCT defect would be equally invisible
  while presenting exactly like those host artefacts. `ci.yml` and `lane.yml` are `ubuntu-latest`; the
  Windows jobs only qualify installers and artefacts. Adding a bounded Windows job for
  `./internal/outbound/...` and `./tests/egressguard` is an open item, not a claim.
- **A relative path in a .NET or PowerShell file API does not follow `cd`.** `[System.IO.File]::WriteAllText('internal/x.go', …)` resolves against the PROCESS working directory, which is the session workspace, while `cd` only changes PowerShell's location. An edit aimed at another worktree therefore lands in this checkout, silently, and the read-back that would have caught it is the only thing that does. Two lanes have already written into the wrong tree this way. Use absolute paths for every write (`Resolve-Path` first, then write), and after any edit in a worktree that is not this one, read the file back and confirm which tree changed before reporting it.
- **No pull requests, but NOT one-push-per-task.** Branch count and duplicated multi-hour sweeps got out
  of control: five PRs meant five oracle jobs. So: no pull requests, and `main` is the only long-lived
  branch. What is now SUPERSEDED is the older "push once, at the end" rule — a lane that sits on twenty
  unpushed commits has never been looked at by a compiler, and on 2026-10-25 a lane's gate and its fix
  travelled in the same push, so the red was argued from a set diff instead of observed. **Commit and push
  at every coherent step**: gate first and let it go red, then the fix and let it go green, and quote both
  run ids. A lane may push as often as it has something coherent to say; the lead merges it into `main`
  locally when its cheap checks pass, and deletes it.
- **Persist expensive CI work** rather than re-paying it: `setup-go` cache, `actions/cache` for the
  pinned SillyTavern `node_modules`, the oracle build root, the harness `node_modules` and the
  Playwright browser bundle. A cache key must PROVE the identity of what it restores (pinned commit
  plus the lockfile hash that goes with it), never merely suggest it, and every hit must print which
  branch it took so the log proves the persistence instead of implying it.
- **Narrowing is a cost control, never a strength control.** A narrowed oracle run reduces recording
  work and, with it, detection: a probe that did not run leaves its fixture byte-identical, so the
  zero-diff gate cannot see it. The scheduled full sweep is the only run whose green covers the whole
  oracle. Never claim otherwise in a comment, a document or a report.
- **Every job has a `timeout-minutes`** sized to measured reality, so a wedged probe or browser fails
  the job instead of consuming a runner for hours.
- **A CI job must be able to tell you WHICH bytes differ.** Prefer `git diff --exit-code` plus the
  diff in the log over a bare exit status. `.github/workflows/ci.yml` uploads the Linux re-record as a
  patch on every run, so a failure can be read rather than guessed at.
- `docs/development-loop.md` lists the tiers and, more importantly, what ONLY the oracle can decide.

`node scripts/dev-verify.mjs` still exists and is still useful as a *classifier* (it says which
checks a change needs), but it is optional advice: on this host it must not be used to run the Go
build or the test suite that CI will run. If you run it, run it with `--explain`.

## Phase order

- **Phase 0:** API/config/startup/data inventories; pinned `public/**` + `default/**`; generated frontend reproduction; Node oracle; multi-observer differential harness; release/installer skeleton.
- **Phase 1:** release-style fresh install, startup/config/default seeding, CLI, frontend, auth/accounts/session/CSRF, settings needed for boot.
- **Phase 2:** settings aggregation/backups, characters/cards, chats/groups, world info, presets/templates, avatars/backgrounds/themes/moving UI/Quick Replies/assets/files.
- **Phase 3:** secrets, proxy/SSRF transport, providers, exact tokenization, streaming/cancel, provider-wire parity, semantic torture tests.
- **Phase 4:** extension static/install/update/version/branch/switch/delete; pinned Tavern Helper deep E2E; LittleWhiteBox standard-API E2E.
- **Phase 5:** every remaining built-in + full release qualification.

Do not skip Phase 0 and do not move a phase gate by replacing missing behavior with stubs.

## Distribution rules

Canonical release asset names are defined in `ARCHITECTURE.md` / `docs/INSTALLATION.md`. Installer scripts download prebuilt assets and verify checksums; they must never fall back to cloning/compiling source. Re-running an installer updates immutable release files only and preserves user data/config/extensions/certs.

Prefer `CGO_ENABLED=0`, pure-Go dependencies and a built-in Git path so minimal production machines do not need extra runtimes. If exact parity requires a native dependency, document the operational cost before adopting it.

## Semantic compatibility probes

At minimum keep pinned real probes for:

- `N0VI028/JS-Slash-Runner@837a6288135cde61522a9279173b98020f08807e`;
- `RT15548/LittleWhiteBox@9e71caef9ba7b3ca324ce9f1cb06a69ff54d734b`.

Never special-case these extensions in production code. They are canaries for the general SillyTavern ecosystem.

## Definition of success

A non-developer can install a prebuilt GoTavern release, start fresh or migrate an existing SillyTavern deployment, use the unmodified frontend and complex supported extension/preset workflows, and obtain the same effective provider requests and persistent/browser state as pinned Node SillyTavern—without Go/Node on the target server and without a data conversion layer.

## Product contract (2026-10-25, after three user-visible P0 failures)

The rules below exist because three defects shipped through a green CI: a provider that could not be reached in
production (`P0-A`), a boot that hangs inside a real SillyTavern directory (`P0-B`) and extension/plugin updates
that happen without being asked for (`P0-C`). Each rule is an invariant with an evidence requirement, because the
failure mode they replace is "the suite was green, therefore it works". The measurements behind them are in
`docs/network-egress.md` and `docs/startup-state-machine.md`.

21. **The target is a usable SillyTavern replacement, not a parity demonstration.** A green differential is a
    means. The acceptance question is always: can a real user, with their real data and their real provider, do
    their real work?
22. **The user's runtime path outranks any mock.** A behaviour verified only against our own peer, mock or
    fixture is `unverified` for production purposes, whatever the fixture says.
23. **Every release claim must be demonstrated with the shipped artifact.** Source-tree tests are necessary and
    insufficient: the packed archive, unpacked into a clean environment, must start against a stock tree.
24. **Startup may not wait indefinitely** — no `flock.Lock()` without a bounded acquisition, no unbounded
    resolver call, no unbounded sleep loop, no join without a producer. Every wait has a named error and a bound.
25. **Startup performs no non-essential network access.** Boot is local; the only allowed lookup is the
    documented docker-hostname resolution, and it is bounded.
26. **Auto-update defaults to OFF, and every ambiguous input resolves to OFF**: missing key, unknown legacy key,
    `null`, unparsed value, unreadable config, migrated config. `true` is only ever read from an explicit,
    parseable, present value — never from a default, a fallback or a merge. This overrides pinned's own default
    (`upstream/default/config.yaml:301`, `:396`); diverging from upstream here is the product decision, and it is
    recorded as such.
27. **Startup does not modify user files as a side effect.** A config that parses is not rewritten because our
    defaults exist. Missing values are supplied in memory and reported; any write is an explicit, logged,
    backed-up migration with an idempotence test.
28. **Existing user data wins.** Never truncate an unknown file, delete an unknown key, overwrite an extension,
    reset a plugin repository, or chmod a user tree implicitly. A dirty git worktree is refused, not forced.
29. **The provider transport must work on the real internet**: TLS with system roots, proxy awareness, bounded
    connect/handshake/header/idle timeouts, response decompression, redirect policy, keep-alive, cancellation.
    A transport that only reproduces wire bytes for a mock writes the mock's contract, not the internet's.
30. **Byte-exact and production transports are different roles.** The wire-exact client exists to observe pinned's
    request bytes; it must not be the client that carries user traffic merely because it was there first.
31. **Every bug is reproduced before it is fixed.** The reproducer must fail for the right reason, and the fix
    must be shown to make that specific reproducer pass.
32. **Never delete or weaken a failing test to get green.** A test that cannot fail is worse than no test.
33. **Never mask a deadlock with a longer timeout, and never mask a readiness race with `sleep`.** Those are the
    two shapes of "fixed" that reappear as a user-visible hang.
34. **CI tests the unpacked release artifact**, in a stock SillyTavern directory, with the same steps a user
    follows in the installation docs.
35. **Errors are causal and safe**: they name DNS, connect, TLS, proxy, timeout, HTTP status or mid-stream close,
    and they never print secrets. "Cannot connect to server" is not an error message.
36. **Documentation may not claim ahead of evidence.** A capability is documented as working only after the gate
    that proves it has run; until then it says `partial` or `not implemented` with the reason.
37. **A subagent's report is evidence, not a summary.** Files inspected, reproducer, root cause, invariant,
    changed files, tests, CI run id, residual risk. "Implemented" alone is rejected.
38. **Release qualification covers the real migration path**: stock tree, existing config, existing data, restart,
    persistence, and the ability to hand the data back to pinned Node.
39. **Lanes own areas, not files-in-flight.** One lane per area and one owner per area; a lane pushes at every
    coherent step (see "Working mode" — the older one-push rule is superseded, because a gate and its fix in the
    same push means the red was never observed); the integrator merges each lane when its cheap checks pass;
    shared architecture changes land first and lanes rebase onto them.
40. **A hang, a crash or a silent mutation discovered in production is a defect in the process too.** Record what
    the process was missing — a gate, a fixture, a timeout, a document — in the same change that fixes the bug.

41. **A source-tree suite cannot see boot latency; only the packaged gates can.** Measured on 2026-10-25: a
    commit whose binary slept 45 s before `app.Start` passed Lane CI and the whole Go test suite, while BOTH
    packaged drop-in gates (Linux and Windows) failed on it inside the 30 s readiness bound. The reason is
    structural -- the suite calls `Start` directly, so anything in front of it is invisible to the suite.
    Therefore: do not read a green lane run as "boot is fine", and any claim about startup latency must cite a
    packaged-artifact run. The inverse also holds: when a boot defect is reported, the first question is which
    gate could have seen it, and if the answer is "none", the missing gate is part of the fix (rule 40).

## Product contract (2026-10-25, second pass: a green CI and a page a user cannot look at)

`GOAL.md` is the locked goal: a real user's long-lived SillyTavern directory, with their real cards,
avatars, backgrounds, presets, variables and 酒馆助手, must work after swapping the backend, and the
final request that reaches the model must equal pinned Node's. The rules below exist because the
suite was green while the product was visibly broken. They extend rules 21-41 and apply to every
lane: a report that cannot answer "does this move us toward `GOAL.md`?" is rejected.

42. **A route the browser always requests is part of the contract even when no test touches it.**
    Enumerated on 2026-10-25: pinned `src/users.js:1213-1219` mounts SEVEN user-data static trees
    (`/backgrounds/*`, `/characters/*`, `/User%20Avatars/*`, `/assets/*`, `/user/images/*`,
    `/user/files/*`, `/scripts/extensions/third-party/*`), and `internal/server/frontend_assets.go`
    served **three** of them. `/characters/<file>.png` — the URL behind a character's full-size
    avatar, its sprites and its live2d — answered 404 while `/characters/*` existed as a directory
    nobody could fetch. No fixture covered it, so nothing failed. The obligation is therefore not
    "implement the routes a fixture exercises" but "implement the routes the pinned frontend builds",
    and the inventory must be derived from the oracle: see rule 43.
43. **Coverage is enumerated from the oracle's own lists, never accumulated from whatever the last
    E2E happened to touch.** Every `router.use(...)` mount, every `endpoints/*.js` router mounted in
    `src/server-startup.js`, and every URL a pinned *frontend* module builds is a row in an
    inventory, and a test diffs that inventory against the Go registrations so a missing row is a
    failure. Per-route discovery is how three mounts stayed missing through a year of green runs: each
    probe covered only the paths its scenario needed, and no gate compared the sets.
44. **The frontend's URL helpers are the server's requirements document.** `public/script.js`'s
    `getThumbnailUrl` builds `/thumbnail?type=<bg|avatar|persona>&file=<name>` and is called by
    `buildAvatarList` for the character list, by `group-chats.js`, `bookmarks.js` and `personas.js`
    for every avatar they render, and by `backgrounds.js` for background thumbnails. Reading those
    call sites is cheaper than discovering each one from a user report, and it is the reason
    "/thumbnail is unimplemented" is a P0 rather than a gap: the browser has no fallback, so every
    one of those images is a broken image.
45. **"Decided boundary" may not be used to justify an absence a user can see.** The architecture
    boundary list records `/thumbnail` as a Jimp codec decision, and the startup differential records
    two of its four known differences as `/thumbnail` 404s. Both statements were true and both were
    treated as *closed*. The user-visible consequence was not recorded anywhere: avatars, persona
    images and background thumbnails do not render. A boundary is legitimate only if the surface still
    works without it (an alternative codec that renders the same picture), otherwise it is a P0 with a
    product decision attached. When a boundary is recorded, the SAME change must record what the user
    sees because of it.
46. **A test asserting the absence of a browser-required asset is a bug report, not a gate.** If a
    fixture's expected value for a core asset is 404, one of the two is wrong and the fixture does not
    get to decide. Core-asset absence is `FAIL`, never `PARTIAL`.
47. **Extension compatibility is not "the files load".** 酒馆助手 / JS-Slash-Runner runs user code in
    an iframe and drives generation, presets, variables, world info, messages and streaming through
    the host page. A feature it implements purely in the frontend is not our burden; every capability
    it reaches through a user file or an API route is. Therefore a helper test must drive a real
    browser against the unmodified frontend and must assert on the provider request and the persisted
    state that the helper produced, not on the presence of a script element.
48. **A preset is compatible only if it changes the final model context.** Loading a 100-prompt
    preset is a parse test. The compatibility statement is: for a given character, chat, world book,
    helper state, variable state and user input, the request that reaches the model backend equals
    pinned Node's — fields, ordering, roles, depths, flags, samplers, stops, tools, reasoning. Two
    halves must hold simultaneously: `Node(X) == Go(X)` for every preset X, and `X != Y` within one
    implementation. The second half is not decoration: an implementation that ignores preset
    selection entirely can satisfy the first half against a weak comparator.
49. **A simulated provider may capture and answer; it may never define correctness.** Expected context
    comes from a pinned Node capture. Writing the expected JSON by hand and making both sides match it
    tests the mock's author, not the product (rule 4 in the differential doctrine).
50. **A harness whose captures do not differ when its inputs differ must fail itself.** If three
    presets produce identical captures, or helper-off and helper-on produce identical captures where
    they must differ, the verdict is `HARNESS NON-DISCRIMINATING` and the test is red. This is rule 15
    applied to a whole harness rather than to one encoding assertion.
51. **Real user artifacts are read-only inputs to qualification.** A long-lived SillyTavern tree, a
    real complex preset and a real character card are read, hashed and copied; the originals are never
    written, never `git pull`ed, never reformatted. A desensitised fixture must preserve every field,
    ordering, enabled flag, depth, role, extension subtree and size class, because the structure is the
    oracle — a 1.1 MB `extensions.tavern_helper` subtree replaced by three prompts is a different
    product. Missing credentials are not a reason to skip: reachability is provable without one
    (`scripts/deepseek-canary.mjs` records the provider's own rejection), and a real completion is
    provable through a provider's anonymous mode (`scripts/live-canary.mjs`).
52. **A user saying "the page is obviously broken" outranks every green run in this repository.**
    When that happens the first question is never "which test failed" but "which measurement could
    have expressed this complaint, and why does it not exist". The answer is the deliverable, in the
    same change as the fix (rule 40). On 2026-10-25 the answer was: nothing in the suite ever loaded a
    page and looked at a picture.
53. **Every lane, commit and report answers the goal question.** "Does this move us closer to
    `GOAL.md`?" A change that adds coverage of a behaviour no user can observe, or that raises a number
    without changing an answer to the scorecard in `GOAL.md` §7, is not progress.
54. **A gate that compares two declarations cannot see the failure that happens when one is executed.**
    Measured 2026-10-25: a lane registered `/User Avatars/{rest...}`, and the inventory gate written to police
    exactly that set compared the PINNED declaration string with the REGISTERED string. It was green. The
    server panicked inside `mux.HandleFunc`, because `net/http` reads a space in a pattern as a method
    separator (`src/net/http/pattern.go:96`), so `main` stopped opening a port: `verify` failed, four unrelated
    suites went red (account-admin, global basic-auth, the adversarial ratchet, and the DeepSeek e2e whose
    binary "exited 2 before answering GET /version"), and a merged commit was unrunnable. Two duties follow.
    When the acceptance of a value is an EXECUTION — registering a pattern, opening a listener, constructing the
    handler, parsing the document — the gate must execute it and not compare spellings; the set-comparison gate
    may stay, but only as a second opinion beside one that builds the real object. And when a merged commit
    cannot start, the report's FIRST line says so: "some tests are red" describes a symptom and hides a
    regression that a revert fixes in a minute.
55. **A run id without its workflow name is not evidence.** Measured 2026-10-25 in the same lane: a mutation
    was reported as SURVIVING from run `40197036022`, which is the **GoTavern drop-in qualification** workflow
    — it boots a packaged archive against a stock tree and never runs the unit suite, so its green could not
    fail. The run that actually judged the mutation was `40197036003` (GoTavern **Lane CI**, failure on
    `TestPinnedFrontendAssetContractMountsServeMarkedBytes/characters`), created in the same second as the
    wrong one. Two commits in this repository produce several workflows each, so `gh run list` shows pairs and
    a one-line summary does not say which is which. Always quote `workflow name + run id + conclusion`
    together; when the verdict is a survivor, re-read the log for the assertion name before acting on it,
    because "the mutation survived" and "I read the wrong job" look identical in a summary line. This is rule
    7 one layer up: the green did not merely fail to prove the claim, it belonged to a different subject.
56. **A real user's card and preset never enter this repository or any artifact -- only a desensitised derivation does.**
    Stated by the user on 2026-10-25 after seeing the fixtures committed, and it overrides any convenience: the
    character card and the preset本体 are the user's property and may contain watermarks, private handles, or prose
    that violates a platform's content rules. THE FILE ITSELF IS NEVER COMMITTED, NEVER UPLOADED AS A WORKFLOW
    ARTIFACT, AND NEVER PRINTED INTO A LOG. What may be committed is a DERIVATION, and only when a generator proves
    it: byte-length-preserving replacement of prose, script bodies and every name-bearing field, plus a scanner
    (`tools/check-fixture-watermarks.mjs`, run in CI) that refuses a URL, a Discord/e-mail/QQ/platform handle, a
    creator credit, an unmarked long string, or a name field that is not a marker. The manifest records the
    originals' sha256 and byte counts, never their content. Cards additionally require a content check for material
    that violates a platform's rules; the generator refuses a card by name until that pass exists, which is why no
    card has ever been in this repository (verified 2026-10-26 across all refs: no commit, no object at the card's
    size, and no object at either raw preset's size).
    Consequence for tests: a leg that needs "a real complex preset" uses the committed DERIVATION, and a leg that
    needs "a user's directory" BUILDS one (`tests/e2e/longlived_test.go` synthesises a card, a chat, a world book, a
    preset and the visual assets in Go). Neither path needs the user's machine, which is the whole point: CI must be
    able to run without ever holding the originals.

    **THE OPERATOR'S BOUNDARY, in one paragraph (2026-10-26, lane/privacy).** What is committed of a real input is a
    DERIVATION and nothing else, and "derivation" is a claim about every CARRIER, not about the prose: the two
    `tEXt` JSON documents the text scanner decodes, an IDAT stream that decodes to exactly one colour so the
    original picture cannot be present however it was encoded, and one declared non-standard chunk (`trAc`)
    re-encoded to its recorded digest. Every other carrier in a PNG -- `eXIf`, `zTXt`/`iTXt`, `tIME`, any unknown
    ancillary chunk -- is REFUSED by `tools/png-carriers.mjs` at build time and again at the CI step, because a
    generator that preserves an unknown chunk "because the reader tolerates it" ships a carrier no check clears;
    the safe default is refusal, and allowing one is a manifest change a reviewer reads. The boundary is also a
    SCOPE boundary, and the lesson generalises beyond images: **intent does not constrain the set.** A `git add -A`
    stages every modified and untracked file in the tree (observed 2026-10-26: a mutation commit absorbed four other
    lanes' unpublished files and the history had to be rebuilt), `COPY . .` copies the build context minus
    `.dockerignore`, and an artifact glob uploads every path it matches. So the privacy claim rests on allowlists
    with digests -- a per-lane path list, the release archive's explicit `COPY` set, the upload globs the fixture is
    absent from -- never on a note saying what should have been included. What an operator may rely on: the
    committed card carries no metadata carrier and its picture is a re-encode (measured, `docs/privacy-audit.md`
    §1.3); a card carrying one is refused before it is written. What is NOT covered, and is listed rather than
    implied: the Go binary's boot egress, `http`/`https`/`WebSocket` used directly by a pinned module, `git`
    subprocess egress, and the browser legs.

57. **A mutation must be produced in an isolated worktree, and recovering a file must go through its bytes.**
    A mutation run exists to OBSERVE A RED; it is not a commit that may carry anything else. Measured twice on
    2026-10-26: a mutation commit produced in a shared checkout by `git add -A` captured four other lanes'
    in-flight files, and the branch had to be rewritten to remove it; recovering a file afterwards through a
    shell redirection then produced a blob no compiler could build, and `git diff` called it binary. Therefore:
    - a mutation runs in its own worktree, its `git show --stat` lists EXACTLY the intended files, and it never
      survives in a lane's history — it is removed by rewriting the lane, not by a revert that leaves the
      mutation in the record;
    - a file is recovered or written as BYTES: `git cat-file blob <id>` → bytes → an explicit no-BOM write,
      VERIFIED by `git hash-object` equalling the original blob id. A shell redirect is not a copy: `>` yields
      UTF-16LE with a BOM and `Set-Content -Encoding utf8` yields UTF-8 WITH a BOM, and both look correct in an
      editor.

## Verification rules added 2026-10-27 (from a day of lanes, each with its measurement)

These are numbered continuing the list above. Each one cost at least one CI run, and each was found by a lane
rather than by review.

58. **A state set through one path must be read back through the framework that reads it.** One lane's four
    consecutive reds were all this, and none was a product defect:
    1. a card's `title` read off the outer element while the pinned template sets it on the inner one
       (`public/script.js:951-952`) — the probe saw `rendered: [null, null]`;
    2. a `<select>` option's DOM `selected` property set, while the framework reads
       `$(select).find('option:selected')` (`preset-manager.js:399-401`) — the row showed `selected: true` and the
       panel still reported the previous preset;
    3. a manager obtained by a bare `getContext().getPresetManager()`, which resolves by the module-level
       `main_api` (`preset-manager.js:76-96`, `st-context.js:288`) — the select that was driven and the manager
       that was queried were different objects.
    Therefore: after setting a selection, focus, `checked`, scroll position or any other cached state, READ IT BACK
    THROUGH THE READER THE PRODUCT USES and fail by name when it did not move. Record BOTH views when two exist
    (`domSelected` and `jquerySelected`) so the disagreement is visible without reproducing it. Related: a
    hand-rolled matcher is a SECOND implementation of a rule and can be wrong while the rule is right — a lane's
    own glob reported a leak that `git check-ignore` refuted, and git was correct.

59. **When a "product defect" and the harness disagree, suspect the harness's own reader first.** Measured across
    two lanes: of six reported product defects in the characters and helper areas, five resolved to parity once a
    capture or the pinned source was consulted — a chat-directory key that matched pinned, a `chats` member
    pinned never assigns, an error shape that WAS the recorded capture, a roster name pinned regenerates at
    write, and one probe whose own asymmetric chunk decoder invented the discrepancy. THE FIRST QUESTION ABOUT
    ANY NEW CLAIM IS "DOES A RECORDED CAPTURE OR EXISTING FIXTURE ALREADY ANSWER THIS", before the derivation is
    written.

60. **A chain of quoted source lines that EXISTS is not evidence that the BEHAVIOUR follows.** A lane's chain
    (`script.js:472` → `#selected_chat_pole` → `characters.js:1115 char.chat = request.body.chat`) was real line
    for line, and the behaviour was still the opposite: `unsetPrivateFields` (`:498-502`) and the V3 re-seed
    (`:585-590`) revert it downstream. A later function can undo an earlier one, so a source reading must be
    confirmed against an OBSERVATION before it becomes a finding, a test or a fix.

61. **A rebase invalidates every run that judged the old commits.** A rebase rewrites commit identities, so every
    `head_sha` a run judged becomes unreachable from the branch it was rebased onto — including commits that were
    on the branch BEFORE the rebase. Measured: a lane inherited a red from exactly this, and another lane's four
    runs became uncitable, which emptied two scorecard rows of their evidence. A lane that rebases must re-dispatch
    before citing any run, or state plainly that it has not. **Corollary: a branch name and an ancestry test prove
    nothing about what a tree CONTAINS** — one lane established that `main` lacked a fix by COUNTING the file's
    lines, because the commit that first carried it had been rewritten and no query could find it.

62. **A merge request is checked by content, not by a total.** The required line is: (a)
    `git diff --diff-filter=D --name-only origin/main` is EMPTY — no whole-file deletions, which is the
    contamination signature; (b) every deleted LINE is in a file the lane owns and is named in a commit message
    with its reason; (c) the deletion count is quoted WITH that explanation. "Additions only" is too crude and
    would forbid legitimate editing; two lanes were saved by (a) after their branches showed thousands of
    deletions of files they had never touched. A merge that resolves CLEANLY is not the same as a merge that keeps
    both sides: a lane's rebase silently took an older commit's version of two files and dropped its own wiring,
    and nothing in `git status` said so — the check is to assert the resolved file CONTAINS what it must.
    **The same signature arrives through the BASE, not only through a merge.** A plain `git rebase origin/main`
    replays every commit from the merge-base forward, so a lane whose base branch is not contained in `main`
    replays THE OTHER LANE'S COMMITS as its own — measured: a lane's rebase tried to replay two ui-viewport
    commits it had merely inherited, conflicted on them, and the correct instrument was
    `git rebase --onto origin/main <that-base>`. Abort on that conflict rather than resolving it: the commits
    being replayed are not yours to resolve.
    **And the signature can be produced by TIME alone.** A branch whose base predates another lane's files shows
    those files as whole-file DELETIONS while containing none of the other lane's work — measured: a lane's diff
    against main showed two deleted files that were main's own additions after its base, and the correct action
    was a rebase rather than reporting a clean diff that was really a stale base. So (a) means "no file is
    deleted that you did not intend to delete", and a file that is absent because it did not exist when you
    branched is a rebase signal, not a contamination one.

63. **Build a vehicle with exactly as many moving parts as the claim needs.** One lane spent four consecutive
    reds on a browser vehicle whose derived preset, staged card and UI select the claim never named; the claim was
    "a helper variable's value reaches the final provider request", which needs one variable, one prompt and one
    generation. Every red was the vehicle. When a leg has failed several times at the SAME step, that is a signal
    about the vehicle, not about the product.

64. **A gate must print the CAUSE, not the file.** Two measured instances, both of which cost lanes a run each:
    `gofmt would rewrite these files: <path>` with no diff, and a ledger gate whose problems were joined with
    newlines inside one error while CI printed only the tail of the test log — so three runs reported "the ledger
    is inconsistent:" and nothing else, and a real blocker (a shallow checkout) stayed invisible underneath a
    genuine but secondary citation problem. Print the diff you want applied; emit each problem on its own line;
    print each `--- FAIL` with the lines that follow it, because the assertion message is what makes a red
    actionable. **And the summary must print the fields its own guards depend on.** A probe recorded per-case
    mechanism fields but not `provenance.serverPid`, so a guard that requires "this ran in a NEW process" had no
    input in the log — and the lane, measuring the CONSOLE stream rather than the uploaded artefact, then reported
    the field as absent and quoted its own blind spot as a finding. Three times in one night a console summary hid
    the evidence needed to read its own red; the fix each time is to print the input the guard reads, not a
    summary of the conclusion.

65. **A function handed to a page as SOURCE has no closure.** `page.addScriptTag({content: fn.toString()})`
    serialises by source, so the function runs in the page with only its arguments and page globals available.
    Measured: a probe's `applyRegexKit` read `MARKERS.*` from module scope and threw `ReferenceError: MARKERS is
    not defined` INSIDE `page.evaluate`. The check is a scan of the SERIALISED text, because no import of the
    defining module can see the loss. Related measured pair, one syntax check blind to both: `MARKERS.greeting`
    read inside the object literal defining `MARKERS` is a module-level TDZ (caught by `await import(module)`),
    while `MARKERS.*` inside a by-source-installed function is a free identifier in the page (caught only by
    inspecting the serialised source). `node --check` passed both, so the rule is not "import instead of
    `node --check`" — the two checks catch different defects and both are needed.

66. **When two subjects' request digests are equal as a MULTISET but differ per slot, the defect is in the
    ACCOUNTING, not the product.** Measured: a probe mapped captures to cases positionally, one case aborted the
    script, and every later body shifted by one — so `chat-alpha` showed an empty-string digest on one subject and
    the other subject's body on the other, with the two subjects holding the SAME SET of digests. Key each capture
    by something the request itself carries (a marker in the payload) rather than by its index, and report
    `unmatched` and `collisions` explicitly.

67. **An instrument that cannot bind must fail loudly, and an assertion should not rest on an instrument when the
    product already exposes the observable.** Measured: a probe wrapped a browser ES module export to count
    `Generate` calls; an ES module export is a LIVE BINDING and cannot be reassigned from outside, so the wrapper
    never bound, the instrument recorded nothing, and the guard failed while the verb worked. The fix is to try
    assignment AND `Object.defineProperty`, RECORD which one bound, and judge by the product's own observables (the
    press was delivered, the page entered a generation, the message text changed).

68. **Absence is at least three different facts, and conflating them attributes a render state to layout.** A
    probe recorded an avatar image `absent` and a comparator called it a reachability difference; the real causes
    were (a) the container had not rendered yet because the roster had not arrived — the two subjects answer
    `/api/characters/all` in milliseconds versus ~14 s, so they were in different states when measured; (b) the
    selector did not exist anywhere, which was the probe's own invention. An observation must carry the
    CONTAINER's state (`present`, `children`, `rendered`), and a pair whose containers differ in state is a NAMED
    REFUSAL, not a difference. Related: wait on the PRODUCT'S OWN state (the roster the frontend exposes) before
    measuring anything derived from it, and refuse by name when it never arrives.

69. **A file that parses, runs and passes every test can still be refused by a formatter, and a serializer can
    change bytes nobody is looking at.** Measured in one day, five distinct ways: a commit message written through
    a double-quoted PowerShell here-string lost characters to backtick escapes (`verify` → `erify`); a YAML
    comment gained a literal BEL (0x07) and made the whole workflow unparseable; `ConvertTo-Json` reformatted an
    evidence manifest so its own parser could no longer read it; `WriteAllText` rewrote a whole file's line
    endings while the logical change was one line; and an appended function lost the file's final newline, which
    `gofmt` refuses even though every line was correctly indented and every test passed. Therefore: verify the
    STAGED blob (`git cat-file -p :<path>`) rather than the working tree, assert the first bytes and the last
    byte, and prefer an explicit writer (or a tool) over a shell construct for anything you generate.

70. **A probe may not be able to reach the state the claim needs, and that is a result.** Measured: a case asked
    whether a note is delivered at a depth past the declared history but inside the budget, and the pinned
    frontend cannot produce that state at the fixture's keep context — raising the insertion point makes the
    trimmer release older turns, which frees tokens, which lets the frontend emit more messages, which moves the
    list the injection is indexed against. The correct answer is `null` WITH the measurements and the mechanism,
    never a fixture change that manufactures reachability, and never a re-record that converts a `partial` into a
    `proven`.

71. **An assertion about a conditional branch must be preceded by an assertion that the branch was REACHABLE.**
    Three consecutive defects in one lane had this one shape — a gate that could be satisfied without the thing
    under test being reached:
    1. comparator guards that did `if (!report) continue` returned an EMPTY problem list when a leg was missing,
       so a missing measurement read as agreement;
    2. a probe exercised only the two flag-carrying call shapes (`isMarkdown`, `isPrompt`), so a rule with
       NEITHER flag was correctly excluded from both and its silence read as "the rule did not fire";
    3. the depth check lives INSIDE the flag clause (`engine.js:348-355` gates, `:361-372` compares), so a
       flagless rule was never depth-checked at all — measured: the same rule fired on the entry-point shape and
       showed the prompt path unchanged at BOTH depth 0 and depth 1, making "depth not satisfied" and "rule never
       admitted" indistinguishable.
    Therefore: assert that the branch is reachable BEFORE asserting what it does, and where a clause excludes
    shapes, assert the exclusion in the SAME test — inert on the excluded shapes, live on the admitted one — so a
    rule that fires everywhere cannot satisfy a two-direction assertion. A red that cannot name which of
    "skipped" and "never ran" happened is not evidence about either.
    **Corollary, measured as the fourth instance of this family in one lane: when a variant exists to NEGATE
    something, its assertions must be inverted with it, or the negation is silently untested.** A
    `disabled-rewrite` variant switches a rule off, and the self-check was still demanding that rule fire — a
    positive control asserted against the variant that removes it. The same inversion applied to a
    `swap-chain` variant, where exchanging the two rules makes the MIDDLE token survive and the FINAL token
    absent, which is the observable the case exists to assert. Each variant now asserts the expectation that
    makes IT evidence, and a negation that fails to take effect is itself a failure.

72. **A satisfied condition is not the event, and a run whose steps were all SKIPPED is not evidence.**
    Two measured instances of one shape — a gate that reports success without the thing under test happening:
    1. A wait for "the reply has landed" was satisfied in **7 ms** by the PREVIOUS turn's reply, because the
       predicate (`chat settled` and `last text non-empty`) was already true before the second send. The leg then
       wrote its marker into an empty user turn and swiped while `isSendPress` was still true; it passed on one
       subject and failed on the other, so the race presented as a subject difference. The fix is to record a
       BASELINE of the page state BEFORE the action and require the state to have MOVED PAST it — and to carry
       `moved` plus the baseline in the result, so a caller that omits a baseline gets `moved: null` rather than a
       silent pass. "The predicate is true" is not "the thing I asked for happened".
    2. A push-triggered `Browser differential` run concluded **success** while all eight of a lane's steps were
       SKIPPED, because the push mode cannot reach them. That is the same green-that-proved-nothing this file's
       working-mode section records, at the run level: a conclusion is about the steps that RAN, and a skipped
       step is unverified rather than passed. Quote the step, not the conclusion, and record such a run as
       "proved nothing" rather than citing it.

73. **A difference recorded in a suppression list stops being compared, everywhere.** A lane measured a real
    provider-wire divergence (a trailing space in `Authorization: "Bearer "`, which `net/http` trims and
    `node-fetch` keeps) and drafted the obvious entry in `PRODUCTION_TRANSPORT_DIFFERENCES` — then read the
    CONSUMER before committing and found that entries in that map are dropped from BOTH SIDES of every
    comparison. Adding `authorization` there would have silently stopped comparing the header that proves a key
    reached the provider, in EVERY scenario, not only the empty-key one. It reverted the draft and expressed the
    divergence narrowly instead, in the existing assertion, comparing the DECLARED value modulo optional
    whitespace.
    This is guard-widening one layer down: the same instinct that accepts a bare `Bearer` when the guard fires is
    the instinct that adds the field to a suppression list, and both convert a measured difference into a
    permitted one. So: a suppression list is for values that CANNOT be compared (a timestamp, a random id) and
    its blast radius is every comparison of that field; a difference that CAN be compared belongs in the
    assertion, as a declared expectation with its mechanism, its scope and its residual risk written beside it.
    Before adding an entry to any list that suppresses comparison, read what consumes the list and count what
    stops being checked.

74. **A noisy checker is worse than no checker, because it gets discarded while the bug class survives.** A lane
    hit a run-time scope error its toolchain could not see: `const presetStaged = ...` was declared INSIDE
    `for (const subject of subjects) { ... }` while a module-scope `subjectGuards` object read it. Two scopes,
    nothing compares them, and `node --check` passes because the code is legal syntax and illegal at run time. The
    guard existed, the input existed, and they could not see each other — the input was on the wrong side of a
    brace, which is rule 64's "the summary must carry the field the guard reads" in the language's own scoping
    rules rather than in a log.
    The lane then wrote a static check for the class, and **version one flagged 140 problems and was worthless**:
    guards legitimately read `observed[subject].halfI.valueOnWire`, where `valueOnWire` is a property of a
    loop-local object rather than a free variable. Filtering to BARE references only — not preceded by `.`, not an
    object key, not a callback parameter, not a `const` inside the guards body — reduced 140 candidates to exactly
    ONE, the real defect.
    Two duties follow. A static check for a run-time error must be MUTATED like any other gate (reintroduce the
    bug, observe the named red, restore BY BYTES, observe green), because an unmutated checker in a tree looks
    authoritative while proving nothing. And a checker that fires on everything is not a strict checker: it is one
    whose output nobody will read, and the defect it was written for survives inside the noise. Report the
    candidate count BESIDE the finding, so a reader can see the check discriminated rather than saturated.

75. **A comparator can be re-run against legs DOWNLOADED from a previous run, so a harness fix is verifiable
    without spending a dispatch.** Two lanes found this independently and it is the cheapest discipline in this
    file. One re-ran its comparator against the six leg reports from a finished run and measured its own fixes:
    failed guards SIX -> THREE, with no run spent. Another replayed a run's real numbers through its judge
    locally and found two INVERTED assertions and one that was too weak, plus a `mutate()` that wrote to
    `recording[0]` — the `/models` GET — so every mutation had passed vacuously. A third verified its new
    diagnosis field against the OLD legs from a superseded run and confirmed it reports `UNRESOLVED` rather than
    guessing.
    The rule: when a run's artefacts are uploaded, the legs are INPUT, and a comparator or judge can be exercised
    against them repeatedly. Dispatch is for producing NEW observations, not for testing whether the reader works.
    Corollary, and it is the same rule as 61: legs recorded BEFORE a fix cannot answer for the code AFTER it — the
    one-byte rule change means the recorded bytes are diagnostic history, and the current claim needs a fresh run.
    Use the download to fix the reader; use the dispatch to judge the product.

76. **A pipeline step that requires its own output has no bootstrap, and its "nothing to do" message must not be
    the same message as "never did anything".** Two measured instances of one class, both from the same lane.
    1. THE ORACLE GRAPH WAS CIRCULAR. `manifest.mjs:280-283` refuses a probe whose declared fixture is not
       committed (`dangling-fixture`), the `changes` job exits 1 on any graph error, and the `oracle` job is gated
       on that output — **so the run that would create the fixture is the run the missing fixture prevents.** All
       114 existing probes declare a fixture and there is no documented bootstrap; the historical precedent
       (`17ecfb0`) put probe and recording in one commit, which is unrepeatable when the recording happens on a
       remote runner. The fix is an explicit NOT-YET-RECORDED state: a committed seed with `recorded: false`, NO
       `results` member, and a `placeholderGuard` stating that `recorded: false` means NOT-AN-ORACLE. **It is
       deliberately not an empty `results`, which would read as "ran and observed nothing"** — the difference
       between "no evidence yet" and "evidence of nothing" is the whole point of the state. Recording then
       replaced the seed entirely.
    2. AN EMPTY PATCH READS AS SUCCESS. A probe printed its fixture to stdout instead of writing it under
       `outputRoot`, so the oracle ran it for 16.3 seconds and produced a ZERO-BYTE re-record patch — which the
       apply script reports as `the patch is EMPTY: this commit is already recorded`. An empty patch is also
       exactly what "never wrote anything" looks like, so the benign message covered the malignant cause. Every
       other probe writes `<outputRoot>/tests/oracle/<name>`; this one had named `argv[3]` `repositoryRoot` and
       assumed it was a checkout.
    The general rule: when a step's failure mode is "produced nothing", the step must be able to DISTINGUISH
    "nothing was needed" from "nothing was produced", and a bootstrap that depends on its own product needs a
    state that says so out loud. Two smaller defects in the same probe belong to this family and were both caught
    by gates rather than review: the ephemeral build root leaked 18 times into compared stderr (now
    `<build-root>`, with the fixture verified to contain zero occurrences of `oracle-build`, `/home/runner` or
    `_temp/`), and the stripping helper used `line.split('').join(marker)`, which does not fail on an EMPTY needle
    — it inserts the marker between every character. `stripPath` now returns its input unchanged for an empty
    needle, checked on both branches.

77. **Before deleting a branch, check that main contains every file the branch has — the mirror of rule 62.** A
    lane that had created nine local backup branches across several rewrites deleted them only after running, for
    each one, `git diff --diff-filter=D --name-only origin/main <branch>`: every branch showed files present in
    `main` and ABSENT from the backup (0 to 29), and **none showed the reverse**, so each was a strict content
    subset of main and nothing unique was destroyed. The risky one differed in only 3 files — all of them its own
    probe, fixture and compat edits — and it too had zero files main lacked.
    Rule 62 asks "does my branch delete files I did not intend?", and its answer is about the branch. This asks the
    other direction: "does `main` contain every file this branch had?" — and it catches a failure no clean-resolve
    check can, because **a merged branch that is NOT a content subset means the merge DROPPED something**. A clean
    `git status` says the resolve was tidy; it does not say both sides survived.
    Related, and the same reasoning: a merged remote branch may be deleted, but re-check ancestry AFTER the delete
    (`git merge-base --is-ancestor <tip> origin/main`), because deleting a branch is the one operation that could
    break a citation made by branch name.

78. **A result that arrives too easily is a claim you have not tested yet.** This is the heuristic behind most of
    the rules above, stated by the lane that produced the most instances of it. Three of its own, in one night:
    a `serverPid` claim that "felt obviously right" and was a blind spot measured off the console stream; a
    redaction it could have widened so the failing guard would pass, which would have turned a measured difference
    into a permitted one; and nine backup branches it could have deleted on the assumption that merging implies
    supersession, which would have been free right up until the one time it was not.
    **What makes this a rule rather than a habit is the asymmetry: the check costs a few minutes and the cheap
    version costs NOTHING VISIBLE.** Nothing fails when the assumption is right, so nothing enforces the check, and
    the one time the assumption is wrong the loss is silent — a withdrawn citation, a difference that stops being
    compared, a branch holding the only copy of something. So the trigger is the FEELING of an easy result, not a
    failing test, and the response is one cheap query: does a capture already answer this, does the consumer of
    this list still compare what I am about to suppress, does `main` contain every file this branch has.
    **The most reliable marker is not the green itself but the EASE OF WRITING THE EXPLANATION.** When the prose
    comes quickly and comfortably, that is the tell: it means the result fits what you already believed, which is
    exactly when nobody checks. Measured in one lane three times — twice it meant the consumer of a list had not
    been read, and once it meant `argv[3]` had been assumed to be a checkout.
    Corollary for whoever reads a green run: the same question applies to it. A gate that passed on the first try,
    a comparison with no differing field, a patch that applied cleanly — each is a candidate for "arrived too
    easily", and the way to test it is to try to make it fail.

79. **A green lane run is not evidence that a merge will pass `verify`.** `lane.yml` and `ci.yml` do not run the
    same checks, and the difference is where merges break. Measured twice in one merge: bringing three new
    provider-wire scenarios into `main` left TWO derived documents stale, checked by two DIFFERENT tools in the
    same job — `node tools/generate-doc-facts.mjs --check` (step 7) and
    `node tools/generate-coverage-matrix.mjs --check` (step 8) — while the lane's own CI was green, because
    `lane.yml` runs neither. The first was `providerWire.capturedScenarios: committed=219 generated=222`; the
    second was `matrix rows[7].P.scenarios: committed=5 generated=8`, the `custom` source's cell.
    The rule for an integrator: after any merge that brings in a NEW fixture, scenario, route or artefact, run the
    derived-document checks yourself before pushing. There are three, all local `node` scripts, all cheap:
    `generate-doc-facts.mjs --check`, `generate-coverage-matrix.mjs --check`, `compat-matrix/check.mjs`. A fact
    COMPUTED from the tree must be recomputed by the change that moves the tree, and a merge is such a change.
    Both gates named their cause precisely before dumping the block (`rows[7].P.scenarios: committed=5
    generated=8`), which is rule 64 working — so the fix is to run the generators, not to read the dump.

80. **When a predicate is wrong, sweep for every instance of the pattern — a weak assertion usually has a twin.**
    Measured in one lane across two runs. Its first-turn save was polled with `if (carries(afterFirst,
    MARKERS.first)) break;`, and `carries` tested only the USER marker. Pinned writes the user turn and the
    assistant reply in that order, so the poll could break on a file holding `[greeting, marker]` with the reply
    still to come: `first-turn-saved` PASSED on a chat whose reply was never written, the reload read 2 messages,
    and the second-turn request was assembled six messages long against the other subject's seven.
    That 45-byte difference was reported once as a possible PRODUCT divergence. It was a harness defect BOTH times.
    The lane then built `reload-carried-the-reply` (does the RELOADED chat contain the reply) and did not ask the
    same question one step earlier (does the SAVED chat contain the reply) — the marker-only assumption was in TWO
    places and it repaired one. Its own words: "I should have swept the file for `carries(` after the first fix
    rather than after the second run."
    **And two green steps covered it**: `first-turn-saved` and `reload-reads-the-chat` both passed on a chat missing
    its reply, neither able to fail for the reason that mattered. So the sweep is for the PREDICATE, not the step:
    when an assertion means "X reached disk", every wait for X must ask it in the same words, and a file-wide search
    for the helper is the check. A fix that repairs one of two identical predicates produces a suite that is green
    in one place and blind in the other, which is harder to notice than a red.
    The lane also declined the tempting wrong fix: the 30-second budget was never exhausted, the poll broke EARLY on
    a condition already true, so a longer timeout would have changed nothing. That is rule 33's shape — a race
    masked rather than named — arriving as an early exit instead of a timeout.

    **AND THE TWIN MAY BE IN A DIFFERENT LAYER, which is where this sweep actually failed once.** The same lane that
    produced this rule fixed an instrument in its PROBE and left the twin in its COMPARATOR: `legsDrove` still
    required `report.regenerate.sawRegenerateCall`, a field the probe no longer writes because a run had measured it
    FALSE WHILE the regenerate worked (a browser ES module export is a LIVE BINDING). So the guard reported "the
    press never reached Generate('regenerate') (calls: [])" for BOTH subjects on a run where both legs had every step
    green and `regenerateRequests: 1` -- rule 67's exact failure, one layer up from where it was fixed. Sweep the
    PREDICATE across the probe, the comparator and the judge, not just within the file you are editing.
    **AND THE SWEEP FOUND THE TWIN, WITH THE REFINEMENT THAT MAKES IT SAFE TO APPLY: do not DELETE the weak
    predicate — it may be correct for its ORIGINAL purpose.** The lane grepped every Q20 probe for the pattern and
    found two more instances, in the regenerate and continue legs, of
    `chatCarrying(files, turnMarker) !== null`. That predicate is the right way to IDENTIFY which chat the leg is
    looking at, because the user turn is what names it; it is simply not sufficient to CONFIRM that the reply
    landed. So the fix was an assertion ADDED BESIDE it (`turn-1-saved-the-reply`, `turn-2-saved-the-reply`), not a
    replacement — and because there is no poll to race in those legs (an explicit `saveConditional` then a read),
    the defect was the assertion's STRENGTH rather than a wait's condition, so narrowing a correct wait would have
    been the wrong instrument. Distinguish a predicate that IDENTIFIES from one that CONFIRMS before touching it.
    **A weak assertion is worse in a leg that must AGREE with another leg than in a single-subject probe**, because
    the disagreement it produces PRESENTS AS A PRODUCT DIVERGENCE. Measured: regenerate operates ON the reply, so
    if the predecessor was never persisted the two subjects are measuring different conversations; continue appends
    to the LAST message, so they are continuing DIFFERENT messages and the equality cannot discriminate at all —
    rule 50's failure wearing a persistence bug's clothes, and exactly the defect that would have made the
    first-ever continue comparison vacuous.

81. **Fixing a defect class is not complete until something stops it coming back AT THAT SITE — a fix that is
    merely remembered will be reintroduced.** Measured in one lane, twice, one commit apart. `page.addScriptTag({
    content: fn.toString() })` installs a function BY SOURCE, so it has no closure; the lane hit that as
    `MARKERS is not defined`, fixed it by passing `markers` through the spec, and then reintroduced the identical
    defect for an unrelated constant (`PROBE_USER_NAME`) one commit later, when it pinned the persona. The
    Node-side write to `settings.json` was a different scope and was never the problem, which is exactly why the
    earlier settings work was correct and the new commit still died with
    `ReferenceError: PROBE_USER_NAME is not defined` before any rule ran.
    Two duties follow. First, the durable fix is a CHECK AT THE SITE, not a note in a commit message: the lane's
    self-test now scans `applyRegexKit.toString()` for any module-level export whose name appears in the shipped
    source and fails if one does. Second, **`node --check` cannot see this class at all** — it is a run-time scope
    error, not a syntax error — so a fourth `node --check` would have proved nothing, and the static scan is the
    gate rather than a supplement to it.
    And the scan's first version fired on the lane's OWN EXPLANATORY COMMENT naming the constant: **a gate that
    reads prose is a noisy checker** (rule 74, inside the gate itself). It strips comments now, and the lane
    verified the check can report a known instance before trusting its negative (rule 12): a real
    `applyRegexKit` yields `[]`, a control that reads the constant yields `["PROBE_USER_NAME"]`.
    Related and worth stating with it: when a value must travel into a `toString()`-installed function, a MISSING
    value must produce a NAMED PROBLEM, never a silent default. A default here would have reintroduced a
    21-byte speaker difference the lane had already chased — and a mysterious byte difference is worse than a
    crash, because the crash names itself and the byte difference does not.

82. **A per-subject discriminator must cover EVERY input the legs are fed, not just the one you noticed — and a
    derivation that reads as the obvious contract can contradict the pinned path.** Two failures in one step, both
    found before a run was spent on a wrong claim.
    **The content-level version of rule 50.** Each leg boots its OWN peer process and the capture peer counts from
    zero, so BOTH subjects were fed IDENTICAL reply text by default: `Q20_REPLY_2` on one leg and `Q20_REPLY_4` on
    the other only because one leg performed an extra setup completion. The lane had already made the SECOND TURN's
    text per-subject (`_GOTAVERN` / `_PINNED`); this was the other half of what the legs are fed, and it produced a
    step that was red for a reason no product difference could explain. **Two legs fed identical bytes cannot
    testify that the products agree** — the harness must be able to tell its own subjects apart in every input,
    which is the same requirement as `artefactsDifferPerSubject` in the opposite direction.
    **And the assertion was a DERIVATION, not an oracle.** `swipesCount after === before` reads as the obvious
    contract. Pinned's own path contradicts it: regenerate calls
    `deleteItemizedPromptForMessage(chat.length - 1); chat.length = chat.length - 1; await removeLastMessage();`
    (`script.js:4408-4410`), so it DELETES the last message and pushes a fresh one, and the regenerated message
    legitimately holds EXACTLY ONE swipe. Pinned's 2 -> 1 was correct behaviour on a contaminated chat; the other
    subject's 1 -> 1 was correct on a clean one. The step now asserts the product's contract (exactly one swipe on
    the regenerated message) and still RECORDS the before-count. Rule 4 with a fresh measurement: where an oracle
    exists, it wins, and the one-line version of the contract is exactly where a derivation hides.
    A third defect was caught before it shipped, by asking rule 15's question of the lane's OWN regex: the first
    pattern `^[A-Z]*_?Q20_REPLY_\d+$` REJECTED `Q20G_Q20_REPLY_2`. Testing it against the three real strings first
    found that, and the fix accepts all three shapes while still rejecting `nope` and `Q20_REPLY_x`.

83. **An unequal precondition and a different assembly produce the SAME symptom — a different digest — so assert
    the precondition BEFORE the bytes.** Measured twice in one project, and the second time cost two runs.
    A lane chased a 21-byte difference between two legs' provider requests and concluded it was an ASYMMETRIC
    PRECONDITION, naming `settings.username`: the pinned leg merged into a `settings.json` the pinned server had
    seeded while the other leg created the file. That reading was right about the KIND and WRONG about the FIELD.
    Pinning the name did not close the gap, and the legs' own console stream named the real mechanism --
    `selectCurrentPersona` (`personas.js`) sets `name1` from `power_user.personas[user_avatar]` when that entry
    exists, which OVERRIDES `settings.username`, and the pinned tree carries a persona row for `user-default.png`
    while a fresh tree does not.
    The generalisable part: **a speaker-name difference and a request-assembly difference are indistinguishable
    from a sha256.** Both produce "the bytes differ", and a guard that reports only that sends its reader to the
    wrong subsystem -- two runs, in this case. So a byte-equality guard must assert its PRECONDITIONS first and fail
    by name when one is unequal, reaching the comparison only when the inputs are known equal. This is rule 64
    applied to a byte gate: the guard must print the CAUSE, and "the digests differ" is not a cause.
    The same ambiguity was raised earlier for a 45-byte difference in another lane, and I ruled then that the
    evidence could not distinguish "the product excludes it" from "the harness reloaded too early". It could not,
    because neither guard named its precondition. Both lanes have since added the precondition assertion, and both
    differences turned out to be harness defects.

84. **An equality between two subjects is only meaningful when paired with the property that would BREAK it.** A
    lane produced the first content-level request equality for a verb -- the two subjects' regenerate requests
    BYTE-IDENTICAL, `nodeEqualsGoRegenerate` green with 12 of 13 guards -- and then found that its thirteenth guard
    was a DERIVATION the oracle contradicted.
    The guard asserted the regenerated request must DIFFER from the turn that produced the reply it replaced,
    reporting "the verb changed nothing" when they matched. Pinned's own source says they SHOULD match:
    `deleteItemizedPromptForMessage(chat.length - 1); chat.length = chat.length - 1;` (`script.js:4408-4410`), then
    the non-swipe branch does `chat.push(newMessage)` (`:6744`). A regenerate rebuilds the request from the chat
    WITHOUT the reply it is about to replace -- exactly the state the previous turn was sent from. Both subjects
    sent `39047ed94e`, 7 messages. The lane had asked for a difference the verb does not and should not produce.
    **What the guard asks now is what actually gives the equality teeth: the regenerated request must NOT CARRY the
    reply it is replacing.** Two requests would also be equal if BOTH subjects kept the old reply in context --
    equal for the wrong reason -- so omitting it is the property that makes the agreement mean the verb rebuilt the
    right thing. This is rule 48's second half ("`X != Y` within one implementation") made concrete for a verb: the
    equality needs a negative beside it, and the negative must be the verb's DEFINING EFFECT rather than a
    difference the verb happens to produce.
    VERIFIED THREE WAYS, none of them argued: the corrected comparator re-run on the SAME recorded legs (13/13,
    exit 0), its own readings (`carriesIt: false` with `sameAsPrecedingTurn: true`), and a MUTATION -- injecting the
    replaced reply's text into the regenerated body turned it RED with BOTH `requestDropsReplacedReply` and
    `goRegenerateDiffersFromGoTurn` firing. A guard that cannot fail is decoration, and this one can.
    THE PATTERN THE LANE NAMED, and it is the sharpest statement of rule 4 in this file: **four of its last five
    reds were assertions that could not fail for the reason they claimed -- a marker-only wait, a marker-only step,
    a live-binding instrument, and now an inverted discrimination -- and in every case the ORACLE (pinned's source
    or pinned's recorded bytes) contradicted the intuitive contract.** The product was correct throughout; what the
    lane was proving is how easily a harness manufactures a confident wrong answer.
    AND ITS CAVEAT IS THE RIGHT ONE: the 13/13 was measured by running the comparator LOCALLY against downloaded
    artefacts, so it must be reproduced by a CI run whose own legs are clean (rule 75's corollary), and the continue
    comparator's guards have still never executed.

85. **The fixture underneath every assertion is the cheapest place for a defect to hide, and a producer/consumer
    SIGNATURE mismatch is invisible to the language's own checker.** This is rule 80's cheapest form: the lane
    swept its assertions, found and fixed the twins, and the next run still produced FIVE reds -- from ONE missing
    argument in the fixture all five rested on.
    `startCapturePeer` called `replyText(replyIndex)` -- one argument -- while the continue probe declares
    `replyText: (ordinal, counterpart) => ...`. So `counterpart` was `undefined` and every reply the peer served was
    the literal string `Q20_REPLY_undefined`. **NOTHING THREW.** The page stored the text, the message count was
    right, and SIX steps passed (`turn-1-saved`, `turn-2-saved`, `continue-issued-exactly-one-request`,
    `continue-grew-the-same-message`, `continue-file-same-line-count`, `continue-file-metadata-appended`). Only the
    five assertions that READ the reply failed -- and every one of those five was shaped like a finding about the
    continue verb. Reading only the failed steps, a reviewer would have concluded that the continue path drops the
    reply, or that the continuation is not appended to the same message. Both would have been wrong, on the run where
    the continue comparator would otherwise have made its first-ever verdict.
    Two consequences. A mismatch between a producer and its only consumer is invisible to `node --check`, because
    each side compiles and each side "works" -- only the PAIR is broken; so the check belongs at the call site and
    must cover every LIVE branch. And a step whose comparison cannot fail is not a check even when it reports FAIL:
    `continue-control-reached` compared `beforeText` with `afterText`, both `"Q20_REPLY_undefined"`, so its text
    comparison could not discriminate -- it went red only because a separate reply-marker requirement rejected the
    string. The lane's own words: "the instrument was accidentally working."
    THE FIX WAS VERIFIED BY A REPRODUCER THAT MUST KEEP REPRODUCING: before the fix the call yields
    `Q20_REPLY_undefined`; after it, three live branches yield `Q20_REPLY_1`, `Q20_REPLY_2` and
    `Q20_CONTINUATION_APPENDED_3 tail`. The check asserts every live branch is well formed AND that the pre-fix call
    STILL reproduces the defect, so it cannot pass by the reproducer quietly ceasing to reproduce. That second
    assertion is the part worth copying: a reproducer that stops reproducing is indistinguishable from a fix.
    A second, smaller defect in the same file: `peerState` was declared AFTER `startCapturePeer`, which closes over
    it, so the code was safe only by ordering coincidence -- the same TDZ class that file already records.

86. **Readiness must be the event the product EMITS, its listener must be installed before the wait, and a harness
    that passes because one subject is FASTER is an asymmetry that manufactures a product difference.**
    Measured in one run, and the diagnosis came from the pinned leg's own event log:
    `generation_started ...564366 chatLength=1`, then `app_initialized ...564954 chatLength=1` and `app_ready
    ...564975 chatLength=1` MID-GENERATION, then `generation_started ...565366 chatLength=1` -- TWO generations
    against the other leg's ONE, with `chatLength` never leaving 1. The chat was re-initialised underneath the
    in-flight send and the user turn was discarded. `first-turn-saved` then failed on the USER MARKER, with the
    pinned file holding only a header and a greeting: the turn was never committed at all.
    THE FLAG WAS SET EARLY AND THE EVENT COMES LAST. `openPage` returned as soon as `script.settingsReady` was true;
    in pinned that flag is set INSIDE `getSettings` (`script.js:8046`), which `firstLoadInit` calls at `:752`, while
    `APP_READY` is emitted by the LAST statement of `firstLoadInit` (`:790`) after `initLoaderHandle.hide()` and
    `fixViewport()`. Between them sit `initDataMaid`, `initItemizedPrompts`, `initAccessibility`, `initSwipePicker`,
    `addDebugFunctions` and a settings update. The drive was pressing send inside that window. **A flag that reads
    like readiness can be set far earlier than the product is ready, so the gate must be the event, not the flag.**
    AND THE LISTENER GOES IN BEFORE THE WAIT. Readiness became `settingsReady && window.__q20SawAppReady === true`,
    with the `APP_READY` listener installed immediately after `domcontentloaded`, BEFORE the preloader wait, while
    init is still running. A hook installed once the loop notices `settingsReady` would be a race in the dangerous
    direction: **an event that has already fired cannot be seen by a listener added afterwards, and the failure
    presents as "ready"** -- the same shape as a satisfied condition standing in for an event (rule 72).
    WHY NOT A SLEEP OR A LONGER TIMEOUT: neither names the event. A sleep widens the window instead of closing it,
    and would have looked like a fix on a leg that happened to be slow.
    AND THE ASYMMETRY IS THE POINT: the other leg satisfied both flags essentially at once, so this cost nothing on
    the subject under test. **A harness that passes on one subject because that subject initialises FASTER is
    exactly the asymmetry that manufactures a "product difference" from timing alone** -- which is what this lane
    spent five runs disproving. A green on the faster subject is not reassurance; it is the reason the difference
    will appear on the slower one.

87. **A mutation that changes something the guard never consults cannot kill it, so a mutation must target the field
    the guard READS.** Measured in a self-test, and it is the "wrong surface" defect arriving in the MUTATION rather
    than in the guard -- which is why the sweep in rule 80 has to reach the mutations too.
    The lane's case 6 had been corrected one commit earlier to read `sides.js.entry` instead of `sides.js.prompt`,
    because a flagless rule fires on the entry-point shape. The self-test's `change-the-js-answer` mutation still
    edited `sides.js.prompt`. **It SURVIVED** -- not because the guard was weak, but because the mutation changed a
    field the guard no longer consults. A surviving mutation is normally read as "the guard is too weak" (rule 3);
    this one meant "the mutation is aimed at yesterday's code", and the two are indistinguishable from the survivor
    line alone.
    So a mutation must be aimed at the field the guard READS, and the check is the same question rule 15 asks of an
    assertion: what input would make this fail? If the mutation's target and the guard's reader have drifted apart,
    the mutation proves nothing about either.
    THE LANE ALSO KEPT ITS EXPECTATION SEMANTICS INTACT while accepting a stronger red: `show-prompt-output-in-display`
    died at `renderedTextIsTheSameOnBothSubjects` rather than at case 3, because the guard ORDER caught it earlier.
    Rather than loosen `expectedGuards` (which means ALL of these must fire), it added `anyOfGuards` (ONE of these
    must fire), so each key keeps its own meaning and nothing is weakened. That is the right shape when a real red
    lands on a different guard than predicted: add a slot for the observed behaviour instead of widening the
    existing one.
    VERIFIED WITHOUT A DISPATCH, on the green run's own six legs: teeth-not-demonstrated with 2 problems ->
    teeth-demonstrated with 12 mutations each dying at its named guard and the real legs green. All eight cases have
    a killing mutation. Rule 75 again.

88. **When a predicate is about a SEQUENCE, read the whole sequence before the first fix — three attempts at one
    flag cost three runs that one pass through the enclosing function would have saved.** This is rule 80's most
    expensive form: the lane swept its predicate across FILES but not across the INITIALISATION ORDER, and each
    successive answer was "too early" or "too late" by exactly one step.
    1. `settingsReady` alone -- TOO EARLY. Set inside `getSettings` (`script.js:8046`), which `firstLoadInit` calls
       at `:752`.
    2. `#preloader` removal -- ALSO TOO EARLY, and the reason is worth keeping: `yoinkPreloader()`
       (`action-loader.js:609`) runs once after the first loader hide, i.e. at `initLoaderHandle.hide()`
       (`script.js:788`) -- BEFORE `fixViewport()` (`:789`) and before `APP_READY` (`:790`). **The preloader marks
       the LOADER finishing, not the APPLICATION initialising**, and those are different events that look alike.
    3. A listener installed after `domcontentloaded` -- TOO LATE. `firstLoadInit()` is called at the END of the
       ready handler (`script.js:12591`), so a fast module finishes init BEFORE `domcontentloaded` fires.
    THE INSTRUMENT WAS NEVER "A BETTER FLAG". It was the event, observed from BEFORE the page can emit it:
    `addInitScript` makes Playwright evaluate the subscription before every page script, so it exists before init
    can fire. And the event name is the LITERAL `APP_READY: 'app_ready'` read from `public/scripts/events.js:5`
    rather than derived from the constant -- a name guessed from a constant is a name that can be wrong in a way
    nothing checks.
    A FALLBACK WAS ADDED FOR THE SAME REASON A SUBSCRIPTION IS NOT PROOF: `fixViewport()` (`:793`) runs immediately
    before the emit and leaves a durable body-style state nothing else produces, and when it fires
    `__q20AppReadyViaFallback` is recorded -- so the artefact says WHICH PATH established readiness instead of
    implying the subscription worked. Rule 64 again: the record must carry the mechanism, not the conclusion.
    THE LANE'S OWN SUMMARY, which is the rule's reason for existing: the line numbers were all inside ONE 100-line
    function (`:693-791`) plus its single call site (`:12591`), and reading that function whole would have taken one
    pass instead of three runs. **When successive fixes to one predicate are each off by a step, stop refining the
    predicate and read the sequence it is trying to detect.**

89. **An export is not a member, and a one-boolean step hides which half of a relationship failed.** Two measured
    defects in one run, and the second is what let the first survive a whole run unseen.
    THE PROPERTY DID NOT EXIST. The lane polled `window.SillyTavern.eventSource` for readiness.
    `globalThis.SillyTavern = { libs, getContext };` (`script.js:293`) carries exactly TWO members, and
    `eventSource` lives in the module's separate `export { ..., eventSource, ... };` block (`:327`), which does NOT
    add a member to `SillyTavern`. So the property was `undefined` on EVERY page forever and the poll could only
    ever time out. The real handle is `getContext().eventSource` (`scripts/st-context.js:138`, beside
    `eventTypes: event_types`), and `SillyTavern.getContext` IS assigned at `:295`.
    **The lane's own words are the rule: it verified that `eventSource` was EXPORTED and never that it was
    REACHABLE FROM THE OBJECT IT READ IT OFF. Those are different claims, and it treated one as the other.**
    Reading the assignment at `:293` -- seven lines -- would have shown what the object carries.
    AND THE STEP PRINTED ONE BOOLEAN, so the run could not say which half failed. The lane HAD a field that would
    have named it (`__q20AppReadySubscribeFailed`) and never looked, and the same one-line message appeared for a
    DIFFERENT cause in the previous run -- so the log was not merely uninformative, it was misleading by
    coincidence. The fix records `__q20Readiness` (`settingsReady`, `appReady`, `subscribed`, `subscribeFailed`,
    `viaFallback`, `preloaderGone`) and all three probes print it in their `page-loaded` detail. That is rule 64's
    second clause again: the summary must carry the fields its own guards read.
    THE FAMILY, and the lane listed it itself: `settingsReady` assumed to mean ready (flag vs event), `#preloader`
    assumed to mean initialised (loader vs init), `domcontentloaded` assumed to mean the page had not run yet
    (already run), and now `eventSource` assumed to be a member (exported vs reachable). **Each time it checked ONE
    END of a relationship and inferred the other.** The check that catches all four is the same: name both ends --
    the value and the object it is read from, the flag and the event it stands for, the signal and the state it
    implies -- and verify the join rather than either side.

90. **A value read from a live binding is a SNAPSHOT, and the product may rebind it before you read it — read through
    the product's own accessor at the moment you need it, and record both views.** This is rule 89's family, and the
    same lane hit it twice in two days.
    `openCharacter` read the character identity immediately after `card.click()`. `this_chid` is an ES-module
    `export let` (`script.js:432`) that the product REBINDS during openCharacter (`:7126`), and the evaluate block
    had taken its value from the `script` namespace BEFORE the click -- so `characterOpen.characterName` was `null`
    while `openedContext.characterName` was `"Seraphina"`. **`chatId` and `characterName` were read from the SAME
    block, ten lines apart, and only `chatId` was correct, because only `chatId` was read through `getContext()`.**
    The consequence was a run where the subject's leg drove clean 21/21 and the ORACLE leg never started: the
    workflow reported "the gotavern Q20 regenerate leg recorded no character name, so the pinned leg has no chat to
    open", and a comparator that never ran judged nothing. A null in one field silently removed the other subject.
    THE RULE: an export is not a member (89), and a member read at the wrong MOMENT is a snapshot of a value the
    product owns and may replace. Read it through the accessor the product itself computes with -- `getContext()`
    (`scripts/st-context.js:123` for `characterId`, `:138` for `eventSource`) -- at the point of use, not from a
    namespace captured earlier.
    AND RECORD BOTH VIEWS, which is rule 58's prescription applied to this family: the fix records
    `thisChid`/`characterName` from the context AND `moduleThisChid`/`moduleCharacterName` from the module binding,
    so a disagreement shows in the ARTEFACT instead of surfacing as an unexplained null. Both failure messages now
    NAME the two fields. A harness that reads one view can only report the symptom.
    AN OPERATIONAL HAZARD FROM THE SAME LANE, worth knowing before it costs a run: its salvage directory reached
    0.2 GB free and `gh run download` failed MID-EXTRACT on a tokenizer file. It collapsed seventeen run directories
    to their result files only (25 MB, every `q20-*.json` and `*-comparison.json` retained) and recovered 6.5 GB.
    Nothing evidential was lost -- but a partial extract left in place is indistinguishable from a complete one to
    everything downstream, so a download that fails part-way must be treated as ABSENT rather than as data.

91. **Search for the ASSIGNMENT, not the identifier: a declaration with no writer is a slot nothing fills, and it
    fails three steps away from its cause.** The same lane hit this three times, and it named the instrument itself:
    a grep for the identifier finds the declaration and the test; a grep for the ASSIGNMENT finds nothing.
    1. `peerState.continuationOrdinal` was declared at `:216` and tested in the `replyText` branch at `:219`, and
       NOTHING IN THE FILE EVER WRITES IT. So the peer answered a plain `Q20_REPLY_N` to the continue as well, and
       three assertions looking for `Q20_CONTINUATION_APPENDED` could not pass. The lane had written the
       declaration, the branch and the assertions in one change and never checked that anything connected them --
       and it claimed the mechanism in the commit message at the time. A single grep for the assignment would have
       found zero results in one query.
    2. `legsDrove` required `sawRegenerateCall`, a field the probe had stopped writing.
    3. `legsDrove` required `sawBusy`, a field that was never captured at all.
    ALL THREE ARE DECLARATIONS WITH NO CONNECTION, and each was discovered by a red that named a SYMPTOM three steps
    from its cause. The check is one query per field: search for where it is WRITTEN, and if there is no writer, the
    consumer is reading a constant.
    AND THE LANE'S OWN FIX CARRIES A SECOND LESSON: it armed the ordinal from the harness's OWN measurement
    (`peerState.continuationOrdinal = requestsBefore + 1`, where `requestsBefore` counts completions the PEER has
    served) immediately before the press, and it made `continuationTail` EMPTY -- because setting it to the marker
    produced `Q20_CONTINUATION_APPENDED_3Q20_CONTINUATION_APPENDED`. **A doubled token that an `.includes()`
    assertion matches happily is the exact shape of a green that proves nothing**: the assertion was satisfied by a
    string the product would never produce. Rule 15's question -- what input would make this fail? -- asked of the
    FIXTURE's own text.
    A THIRD, SMALLER ITEM FROM THE SAME RUN: the lane misread a ternary
    (`wrapStatus = cond ? 'bound' : (wrapStatus === 'not-installed' ? ... : wrapStatus)`) as clearing an exception
    message when it preserves it, and it TESTED the expression in node rather than asserting its reading -- which is
    why it did not "fix" working code. The artefact already said
    `defineProperty-threw: Cannot redefine property: Generate`, correctly, and that was never the failure.

92. **A redaction applied to each capture INDEPENDENTLY, with a predicate the two sides' RAW values do not satisfy
    alike, makes a comparison that can never pass -- and a log's RENDERING of a value is not the value.** One red on
    main, two defects, and the second one cost the diagnosis its first hypothesis.
    THE COMPARISON COULD NOT PASS. `probe-provider-wire.mjs:516` redacted an authorization header when
    `/^Bearer\s/i` matched. Pinned's raw value is `Bearer ` -- pinned builds `'Bearer ' + apiKey`
    (`chat-completions.js:933`) and node-fetch puts the trailing space on the wire -- so it MATCHED and was rewritten
    to the marker. GoTavern's raw value is `Bearer`, because `net/http` trims the optional whitespace RFC 7230 3.2.4
    requires a recipient to strip, so it did NOT match and stayed raw. The comparator then read
    `Bearer <redacted>` against `Bearer` AT THE SAME HEADER. The fix accepts an empty remainder
    (`/^Bearer(\s|$)/i`) so both sides normalise identically, and the scenario keeps its teeth because the
    declared-key assertion still compares the RAW value modulo OWS -- a missing header, a different scheme and a
    non-empty key all still fail.
    This is rule 83's family, and the new member is worth naming: **the precondition that differed was not the
    request, it was the HARNESS'S OWN REWRITE OF IT.** A normalisation step is a precondition, so it must be applied
    to both sides by a predicate that both sides can satisfy -- otherwise the comparison measures the redactor.
    AND THE LOG LIED ABOUT THE VALUE. The failure printed `pinned Node: "***"`, and I built a hypothesis on it: a
    masking pass, a marker, an already-redacted form. **The subagent MEASURED instead of reasoning and found no `***`
    literal or asterisk generator anywhere in the repository, and `git log -S'***'` over the probe's whole history
    empty.** The pinned capture that same process wrote is the run's uploaded re-record patch -- `1 file changed,
    1 insertion(+), 1 deletion(-)`, that line being `authorizationKeyVerified`, EVERY HEADER BYTE UNCHANGED
    (blob `f11a9ff` -> `5f1667b`, verified by applying the patch and hashing). So `***` was a log-pipeline artefact
    and the reproducible difference was the one above; the layer that rewrote it was never identified, and the report
    says so rather than inventing one.
    THE RULE: **diagnose from the ARTEFACT the process wrote, not from the log's rendering of it.** A log line is a
    downstream transformation of the evidence and may contain values no component ever produced -- and a hypothesis
    built on such a value wastes the diagnosis. The authoritative channel is the file, the patch, or the capture,
    and its bytes can be hashed.
    AND THE REPAIR'S OWN CHECK IS THE MODEL TO COPY: before concluding, the subagent verified the OTHER consumer of
    the same redaction (`internal/server/chat_completions_oracle_test.go:525`, `HasPrefix(lower(value), "bearer ")`)
    and established that its binary pins `GOTAVERN_OUTBOUND_WIRE_EXACT=1` (`transport_mode_test.go:25-31`), so the Go
    replay drives the wire-exact client, reproduces pinned's `Bearer `, and still matches -- the probe's leg runs the
    PRODUCTION transport, which is precisely the difference this red was measuring. A fix to a shared predicate must
    be checked against every other reader of it.

93. **A field that one probe ASSERTS and its twin only RECORDS is a derivation in one of them -- and the twin's green
    says which. Compare your twins before writing the assertion.** Measured on the last red standing between a lane
    and its merge, and the product was correct again.
    The step `continue-ui-shows-the-grown-message` failed on `domMessageCount === chatLength` (6 against 5). That
    equality was a DERIVATION the lane wrote: `#chat .mes` counts RENDERED elements, `chat.length` counts chat
    RECORDS, and `addOneMessage` (`script.js:2551`) has an `isSmallSys` path and a `type:'swipe'` path that update in
    place. **They are different counters by design**, so the assertion joined two populations and called the
    difference a defect. Its own `domLastText` was `"Q20_REPLY_2 Q20_CONTINUATION_APPENDED_3"` -- the continuation
    appended to the reply already there, which is `appendFinal` exactly, and what the step exists to check.
    THE EVIDENCE WAS ALREADY IN THE REPOSITORY. The REGENERATE probe records `domMessageCount` (`:472`) and NEVER
    compares it to `chatLength` -- and that leg went 13/13 on the SAME chat, twice. **A field one probe asserts and
    its twin only records is a derivation in one of them, and the twin's green says which.** Two probes over the same
    subject are each other's cheapest oracle; the lane's own words: it should have compared its twins before writing
    the assertion.
    The fix makes the step assert what it was NAMED for (the DOM text carries the continuation marker) and REPORTS
    `domMessageCount`, `chatLength` and `domMinusChat`, so a rendered-row change stays visible without failing a step
    that never claimed to test it. That is rule 64's shape: report the mechanism, assert the claim.
    AND AN ASSERTION DELETED BEFORE IT WAS COMMITTED, for the right reason: the lane added `lastText === domLastText`
    and removed it in the same edit, because it could verify `domLastText` from the run's failure detail and could NOT
    verify that the RECORD's text is byte-identical to the RENDERED text -- markdown processing sits between them.
    **Asserting an equality you have not observed is how a step goes red for a reason it did not name.** Deleting it
    was the correct action, and deleting it BEFORE the run rather than after is what saved the run.

94. **A fallback verified on one probe is not verified on the other -- grep the CONSUMER's field name in the PRODUCER
    before shipping the consumer.** This is rule 91 generalised from ASSIGNMENTS to FIELD NAMES ACROSS FILES, and the
    same lane paid three runs for it.
    THE LEG THAT PROVED IT. The continue probe's GoTavern leg went FULLY GREEN, 24/24, including every step the lane
    had been chasing (`continue-grew-the-same-message`, `continue-ui-shows-the-grown-message`,
    `continue-file-holds-continuation-in-same-message`, `next-request-carries-no-continue-nudge`) -- and the PINNED
    leg never started, because the workflow reported that the leg recorded no character name in
    `characterOpen.characterName` OR `openedContext.characterName`. The continue probe wrote NEITHER: its
    `openedContext` recorded exactly `{ chatId, chatLength, thisChid }`. A fallback added one run earlier worked
    perfectly and had nothing to fall back to.
    THE PROOF IT WAS THE HARNESS, FROM THE SAME RUN: the REGENERATE step resolved "the pinned leg will open the card
    the product opened: Seraphina" -- same tree, same shared `openCharacter`, same workflow line. It worked because
    the REGENERATE probe records `characterName`. **One workflow line covered BOTH steps, and only one of the two
    producers emitted its input.** The lane's own words: a fallback verified on one probe is not verified on the
    other.
    THE FAMILY, LISTED BY THE LANE, AND IT IS ONE SHAPE: `continuationOrdinal` (declared, never assigned),
    `characterName` (produced by one probe only), `domMessageCount` (asserted in one probe, only recorded in its
    twin). **Three defects, one shape: one side of a producer/consumer pair was verified and the other was assumed.**
    THE CHECK IS TWO QUERIES: grep the CONSUMER's field name in the PRODUCER, and for a shared code path grep it in
    EVERY producer that path covers. Rule 91 told the lane this and it applied the lesson to assignments rather than
    to field names across files -- so the rule is restated here at the wider scope deliberately.
    THE FIX IS RULE 90 APPLIED RATHER THAN RESTATED: the continue probe now records `characterName` from the
    CONTEXT's `characterId` plus `context.characters` (`st-context.js:119/123`), so the field is read through the
    product's own accessor at the point of use instead of from a binding captured earlier.

95. **A field the product CANNOT write is false by construction, so an assertion on it is not a gate -- and a
    replacement assertion must be tested in BOTH directions before it is committed.** Two defects behind six reds in
    the run where a comparator finally executed, and the second is the reason the first did not matter.
    FALSE BY CONSTRUCTION. `legsDrove` required `sawContinueCall`, which needs `__q20GenerateWrap`, which needs
    reassigning `script.Generate` -- a live ES-module binding. BOTH legs recorded
    `defineProperty-threw: Cannot redefine property: Generate`, so the field was `false` on every run that will ever
    exist, while all 24 and 23 steps passed. **An assertion on an impossible field cannot fail for the right reason
    and cannot pass for one either; it is a gate that only reports the harness's own impossibility.** This is rule
    91's purest form and the FOURTH member of that family in one lane, after `sawRegenerateCall`, `sawBusy` and
    `continuationOrdinal` -- and the sharpest, because here the PROBE had already stopped reading the field and the
    COMPARATOR still did. A field is not evidence of an effect because it is named after one; judge by the effect
    (press delivered, generation entered, last message grown in place) and keep the unusable mechanism reported in
    `details` rather than asserted on.
    AND THE REPLACEMENT WAS TESTED IN BOTH DIRECTIONS, which is the part to copy. The lane checked the substitute
    against a RECORDED artefact before committing: the real subject gives `grewInPlace = true` (`"Q20_REPLY_2"` ->
    `"Q20_REPLY_2 Q20_REPLY_3"`, `lastIsUser:false`), and a negative control in which the subject APPENDS instead
    gives `false` and the guard rejects it. **A substitute assertion that can only ever pass is the same defect
    class as the one it replaced**, and the negative control is the only thing that distinguishes them.
    AND THE FIRST DEFECT IS RULE 94'S SHAPE AT A CALL SITE. `sameChat` reported "the two subjects continued different
    message indices: 4 vs 10" because clicking a card opens its LAST-USED chat, and the regenerate step passed
    `--chat-id` while the continue step did not -- forty lines apart in the same workflow, added in the same lane. The
    correction had been lifted into ONE of two parallel call sites. When a fix is applied to a call site, grep for
    its TWINS in the same file before committing it.
    THE LANE'S OWN ASSESSMENT IS THE RULE'S JUSTIFICATION: six reds in one run looked bad and were not -- one missing
    argument and one impossible field -- and **both were invisible until both legs drove clean, because a comparator
    that never ran could not have reported either.**

96. **Fixing the side that CONSUMES an input is not fixing the input -- grep the ARGUMENT NAME in the PRODUCER. And a
    gate that reads state captured BEFORE the operation it gates produces a plausible run on the WRONG SUBJECT, which
    is worse than a red.** Two defects from the run where an effect-based judgement worked and five reds remained.
    THE ARGUMENT WAS ACCEPTED AND SILENTLY IGNORED. The workflow resolved and passed `--chat-id` -- its own log read
    "the pinned leg will open the card the product opened: Seraphina (chat: Seraphina - 2023-5-12 @21h 32m 29s 224ms)"
    -- and the pinned leg produced NO `chat-selected` step, while the regenerate leg on the SAME run did.
    `q20-continue-probe.mjs` had no `argumentValue(process.argv, '--chat-id')` and no `openCharacterChat` call at all.
    **A command-line argument that nothing reads is accepted, ignored, and leaves the run looking normal** -- there is
    no error, because a process is free to ignore its argv.
    AND THIS WAS THE SECOND TIME IN THREE RUNS, WHICH IS WHY IT IS A RULE. One run earlier the lane fixed the workflow
    CONSUMER (`openedContext.characterName`) while the probe PRODUCER wrote nothing; this run it fixed the workflow
    CONSUMER (`--chat-id`) while the probe PRODUCER read nothing. **Fixing the side that consumes an input is not
    fixing the input**, and the check is a grep for the ARGUMENT NAME in the PRODUCER -- not for its handling in the
    consumer, which is exactly the side that was already correct both times. The lane's own words: it stated this
    lesson two runs earlier and then did not apply it. This is rule 94 at the CLI boundary; the fix was to LIFT the
    regenerate probe's already-proven block (read `--chat-id`, `openCharacterChat` (`script.js:7744`), read the
    selection back through `getContext()`, `chat-selected` failing by name) rather than write a new one.
    AND THE QUIETER DEFECT, FOUND WHILE FIXING IT, IS THE MORE DANGEROUS ONE. The probe's "this chat already has
    enough turns" gate read `openedContext.chatLength` -- a value captured BEFORE the chat was selected. On a leg that
    switches chats, that is the conversation the card RESUMED, i.e. precisely the 11-message chat the change existed to
    escape. **A gate reading a pre-operation value as if it were post-operation produces a run that looks plausible on
    the wrong subject**, and the lane's assessment is exact: that is worse than a red, because a red names a problem
    while this names nothing. The gate now reads the SELECTED chat's length. Whenever a guard's input is captured at a
    different moment than the state it is guarding, assert WHICH state it read.
    THE RESULT THE RUN CARRIES: `legsDrove` is GREEN under the effect-based judgement, six reds became five, and all
    five share the one cause above. Regenerate now has FIVE CI runs at 13/13 (`b354b8c`, `f514aa0`, `9df0f25`,
    `f3474f1`, `59dabb9`). Continue's comparator has run TWICE, neither time against two identical conversations, so
    it still has no equality and Q20 stays `partial`.

97. **A subject captured from a LIVE, MUTATING source is not a snapshot: the oracle leg must be handed a FROZEN copy
    taken at the moment the observation was made -- and a fallback to the live source IS the defect, so refuse by name
    instead.** Measured, with both artefacts printed side by side.
    SAME CHAT, SAME FILE, DIFFERENT CONTENTS. Both legs opened the same `chatId` and the same file path, and the
    snapshots differed:
        PINNED                          GOTAVERN
        [4] A: Q20_REPLY_2 Q20_CONTINUATION   [4] A: Q20_REPLY_2
        [5] U: "Q20 continue residual probe turn"   <-- absent in GoTavern's snapshot
        [6] A: Q20_REPLY_4                          <-- absent
    Seven messages against five, because the pinned leg was given `--data-chat "$tree"` -- the GoTavern leg's LIVE data
    root, read at the moment the pinned leg STARTED -- by which time the GoTavern probe had already run its
    residual-state check (`sendTurn 'Q20 continue residual probe turn'`, `:549`) and written a real user message and a
    real reply into that tree. **The pinned subject continued a different message than the GoTavern one**, so the
    comparison was between two different conversations while every identity check passed.
    THE FIX IS A HANDOFF SNAPSHOT: the probe copies its root to `--handoff-tree` AFTER the continuation and BEFORE the
    residual turn, and the pinned leg is given that. And a leg that produces NO handoff **refuses by name rather than
    falling back to the live root, because the fallback IS this defect** -- the same principle as rule 17's refusal
    being distinguishable from an unimplemented branch.
    THE NEAR-MISS THAT IDENTIFIED THE MECHANISM: the regenerate leg is immune FOR A MEASURABLE REASON -- it sends no
    turn after its snapshot, and its pinned leg reads 5 messages / 6 lines, exactly what the GoTavern leg recorded. So
    when one leg of a pair is green and its twin is not, compare what each does AFTER its observation; that difference
    is usually the mechanism.
    AND A REFUTED HYPOTHESIS IS RECORDED AS SUCH. The lane predicted the two legs "ran on different chats". They did
    not: `sameChat`'s chatId check AND the file-path check both passed, and only the INDEX and COUNT differed -- which
    is what pointed at tree CONTENTS rather than selection. Had the prediction been asserted, it would have "fixed"
    the selection code that was already correct. Rule 60 in a new costume: a reading must be confirmed against an
    observation before it becomes a fix.
    THE LANE'S PATTERN, STATED PLAINLY AND WORTH KEEPING: continue's comparator has now executed TWICE and produced no
    equality, and **both times the cause was a defect in the lane's own harness, never the product** -- first a
    wrapper field that cannot be written (rule 95), now a tree copy taken at the wrong moment. The product has driven
    24/24 green on every attempt. Regenerate is at 13/13 across SIX CI runs; Q20 stays `partial`.

98. **An equality between two subjects must first assert that both STARTED FROM THE SAME STATE -- the state COPIED
    must be the state READ -- and that assertion must be a HASH, not an incidental symptom.** Rule 83's family, with
    the member that shows why a symptom is not enough.
    THE HASHES NAMED THE CAUSE, AND THEY WERE ALREADY IN THE ARTEFACT:
        gotavern handoff sha            229e3f4d   == gotavern fileAfterContinue.sha256
        gotavern preContinue.file sha   252c497c
        pinned   preContinue.file sha   229e3f4d   <- the POST-continuation bytes
    The handoff had copied the tree AFTER the continuation, so the pinned subject started from a chat the GoTavern
    subject had **already continued**. Both subjects ran the same verb from different starting states -- and the
    diagnosis needed no new measurement, only a comparison of three hashes the run had already written. When a run
    records digests, read them against each other BEFORE reasoning about behaviour.
    AND THE SYMPTOM ONLY CAUGHT IT BY LUCK. `sameChat` failed on one line -- "the message being continued has
    different lengths across subjects: 11 vs 39" -- because the two strings happened to differ in LENGTH. **A
    continuation of the same length would have slipped through**, and `nudgeAssemblesLast` / `nodeEqualsGoContinue`
    would have compared two different experiments silently and possibly reported `match`. So the fix is not a better
    symptom but an explicit precondition: a clause requiring
    `handoffTree.preContinueSha256 === pinned.preContinue.file.sha256`, **the state copied must be the state read**,
    naming both hashes otherwise, and ordered PRIOR TO every equality below it. A guard that catches a class only
    when the class happens to be visible is not a guard for that class.
    AND THE FIX MAKES THE CLAIM CHECKABLE: the handoff is taken immediately after `report.preContinue` and BEFORE the
    press, and `handoffTree.preContinueSha256` records what was copied -- so the next run SAYS both subjects started
    identically rather than leaving it to inference.
    THE LANE'S HONEST LEDGER, WORTH KEEPING AS A RESULT: five runs, and **every single red was a defect in the lane's
    own harness, never the product** -- a wrapper field the browser cannot write (rule 95), `--chat-id` passed by the
    workflow and never read by the probe (rule 96), a tree copied from a live root containing the probe's own residual
    turn (rule 97), and a handoff taken one step too late. **0 product defects found in this lane.** The product has
    driven 24/24 green on every attempt, and the mechanism -- one request, the message grown in place, the file
    holding the continuation, metadata appended, no residual nudge -- has been green on BOTH subjects since
    `40559516968`. Regenerate is at 13/13 across SEVEN CI runs; Q20 stays `partial`.

99. **A threshold is a PROXY for a state, and a proxy can give two subjects opposite answers on the same run: ask the
    state itself, from the identified artefact, with the same rule and the same input for both subjects.** Measured,
    and the run's own counters show it.
    THE PROXY. The setup gate was `chatLength < 3` -- a LENGTH THRESHOLD standing in for "have the two setup turns
    been driven". It reads 0 on a fresh chat, 5 after setup, and anything at all on a tree that happens to carry
    history. On one run it gave the two subjects OPPOSITE answers:
        gotavern openedContext.chatLength 0   -> the gate RAN the setup turns  (4 chat completions)
        pinned   chatSelection.chatLength 5   -> the gate SKIPPED them         (2 chat completions)
    so pinned sent its continuation FIRST, with no preceding turn: "pinned: the continued request has no messages
    array", "one of the subjects produced no continued request". **Three reds, all of them the setup rather than the
    verb under test.** A proxy that can disagree with itself across subjects is not a shared precondition; it is a
    second experiment.
    THE FIX ASKS THE STATE. The gate now asks whether the OPEN CHAT already carries THIS LEG's second-turn marker,
    read from the chat file identified by the post-`chat-selected` chat id -- same rule, same input, both subjects --
    and `setupDecision` records the chat, the counts, `carriesPredecessor` and the old length side by side so the
    proxy and the state can be compared in the artefact rather than in prose.
    AND THE PRECONDITION GOT ITS OWN GUARD, VERIFIED AGAINST THE RUN THAT MOTIVATED IT. A new `sameSetup` requires
    that both subjects record a boolean `carriesPredecessor`, that those AGREE, and that the chat-completion counts
    match -- and it was checked against this run's own artefact (4 against 2), so it fires on exactly this defect
    rather than being an assertion that can only pass. Rule 98's prescription again, and rule 95's discipline: a new
    guard is verified against the failure that motivated it.
    THE LEDGER, ON THE RECORD: continue has now had SIX runs and **every red has been this lane's own harness, never
    the product** -- a wrapper field the browser cannot write (95), `--chat-id` passed and never read (96), a tree
    copied from a live root holding the probe's own residual turn (97), a handoff taken one step too late (98), and
    now a length threshold doing a marker's job. **The product has driven 24/24 green on every single attempt.**
    Continue has 10 of 13 guards green and the last three are attributable to the setup divergence this change
    removes. Regenerate is at 13/13 across EIGHT CI runs; Q20 stays `partial`.

100. **"Cannot decide" is not a third answer when the product's own state has already decided -- an absent file is a
     VALUE, not an unknown -- and a guard must record WHICH SOURCE it read, so two routes to the same answer stay
     distinguishable.** Measured by the guard written one rule earlier, on its first execution.
     THE GUARD FIRED FOR EXACTLY THE REASON IT WAS WRITTEN, and it named the divergence rather than reporting a
     symptom:
         gotavern setupDecision: openChat null, lines null, messages 0, carriesPredecessor false
         pinned   setupDecision: openChat "...Seraphina... .jsonl", lines 6, messages 6, carriesPredecessor true
         completions: gotavern 4, pinned 2
     That is rule 99's discipline paying off immediately: a precondition guard, verified against the failure that
     motivated it, fired on its first real execution and localised the defect in one read.
     AND THE PINNED LEG WAS RIGHT. The GoTavern leg had just opened the card; its chat was EMPTY and had never been
     SAVED, so `readChatFiles` matched nothing and the gate read `null`. Pinned, started from the handoff, read the
     real 6-line file. **Same question, two different sources -- one present, one absent.** The gate then treated "no
     file" as "cannot decide", when the answer for an unsaved empty chat is FALSE: the predecessor is a MESSAGE, and
     a chat with no messages cannot carry one. **An absent artefact is a value the product has already determined,
     not a gap in the harness's knowledge** -- rule 17's distinction between a refusal and an absence, applied to a
     file lookup.
     THE FIX READS THE SOURCE THAT EXISTS AND RECORDS WHICH ONE IT USED: the FILE when one matches, the PAGE's own
     `chat` array otherwise, recording `file` | `page` | `no-file-and-no-page-chat` plus the files on disk -- so the
     two routes to `false` stay distinguishable in the artefact instead of collapsing into one. Rule 64 again: the
     record must carry the mechanism.
     AND ONE MORE INSTANCE OF RULE 90: `chatAfterSelection` is now recorded and RE-READ AFTER `chat-selected`, because
     the pre-selection array describes the chat the card RESUMED, not the one the leg switched to. A value captured
     before the operation it describes is a snapshot of the wrong subject.
     THE LEDGER, SEVEN RUNS, AND IT HAS NOT CHANGED CHARACTER ONCE: every red has been this lane's harness -- a wrapper
     field that cannot be written (95), `--chat-id` unimplemented in the probe (96), a live-root copy carrying the
     probe's own residual turn (97), a handoff one step too late (98), a length threshold doing a marker's job (99),
     and now an unsaved-chat file lookup. **The product has driven 24/24 green on every single attempt: 0 product
     defects found in this lane, across three verbs.** Regenerate is at 13/13 across NINE CI runs; continue has 9 of
     14 guards green and the four remaining all trace to this gate. Q20 stays `partial`.

101. **A positional index is a DERIVATION about the shape of the drive, used to locate a record whose IDENTITY the
     product already stamped -- select by the product's own marker, not by position.** And when a guard cannot
     identify its subject, it must say so BY NAME rather than dereference `undefined` and blame the other subject.
     THE EQUALITY WAS IN THE ARTEFACT AND THE COMPARATOR COULD NOT SEE IT. Measured directly from the run's two leg
     files:
         gotavern continue request sha  a1e050cbfa0f
         pinned   continue request sha  a1e050cbfa0f      <- BYTE-IDENTICAL
     while four guards each located the continue the same way:
         const continued = requests[requests.length - 3] ?? null;
     `length - 3` means "the continue" ONLY IF the leg drove exactly two setup turns first. The pinned leg, started
     from the handoff, found those turns ALREADY PRESENT and correctly SKIPPED them
     (`setupDecision.carriesPredecessor: true`, 2 completions instead of 4), so `length - 3` was `undefined` and the
     guards reported "the continued request has no messages array" and "one of the subjects produced no continued
     request" -- **while that subject's continuation request was byte-identical to GoTavern's.** The instrument
     declared the product broken in the same run whose bytes proved it correct.
     THE FIX SELECTS BY THE PRODUCT'S OWN MARKER: `continueRequestOf` takes the completion whose last message carries
     `configured.continueNudgePrompt`, and `producedRequestOf` the completion before it on the same leg. A leg whose
     continue cannot be identified now says so by name instead of dereferencing `undefined` and blaming the other
     subject -- rule 17 again, a refusal must be distinguishable from an absence.
     AND THIS IS THE MOMENT THE LANE'S THESIS IS PROVEN, which is why the rule exists: NEITHER VERB EVER HAD A PRODUCT
     DEFECT. Every single red in NINE runs was this lane's instrument, and **the product's bytes were correct the
     whole time -- including in the run whose comparator called it broken.** The lane's own statement of why it can
     now say so is the operational lesson: **the only reason is that the artefacts were compared DIRECTLY instead of
     trusting the guard's verdict.** That is rule 59's first question ("does a recorded capture already answer this")
     and rule 75's discipline (measure the artefact, not the console) applied at the end of a long chase -- and both
     of them would have shortened it by nine runs if they had been asked at the start.
     THE LEDGER, FINAL FORM: nine runs, six harness defects, ZERO product defects across three verbs, with the product
     driving 24/24 green on every attempt. Regenerate is at 13/13 across TEN CI runs. Continue's comparator has now
     produced a byte-identical continuation request on both subjects, measured from a run's own artefacts; Q20 stays
     `partial` until a run reports it green.

102. **A guard's condition must read the fact its name claims, and THE GUARD MAY EXIST IN MORE THAN ONE PLACE
     -- fixing one occurrence is not fixing the guard.** Measured on the Q19 framing lane. The guard
     `hopCutBothSubjectsMidStream` read a field documented as "the durable fact" and required it to equal ONE
     vehicle's mode string:
         gvHop.mode === 'cut-at-head' && pnHop.mode === 'cut-at-head'
             && gvHop.anyCut === 'cut-at-head' && pnHop.anyCut === 'cut-at-head'
     **First run** (`Browser differential` 40647194771), vehicle = `cut-at-head`: it recorded `true` while the
     partial-text guards beneath it were UNSATISFIABLE -- a head cut releases no content frame, so
     `contentStates: 0`, `textAfterCut: null`. A correct verdict for the wrong reason, and the disagreement
     between its recorded value and its recomputation was the only thing that localised the fault.
     **Second run** (`Browser differential` 40654598370), vehicle = `cut` after three complete frames, which
     measured `anyCut: "cut-after-bytes"`, `contentStates: 2`, `textAfterCut: "Hello from the"` identically on
     both subjects: the same guard recorded **`false`**, because `'cut-after-bytes' !== 'cut-at-head'`. Its
     diagnostic printed `undefined` -- the `??` fallback failing over a MODE mismatch, not a missing field --
     so the comparator reported "the cut the abort surface is about did not happen to that subject" while the
     leg file recorded the cut that happened.
     **Third run** (`Browser differential` 40659680375): the comparator's copy was fixed, the run STILL failed,
     and the identical condition was found in `tools/browser-evidence/streaming-framing.mjs` -- a second,
     independent implementation of the same guard, in the file that verifies the committed artefact. **That**
     copy, not the fixed one, had been printing the `undefined` diagnostic for three runs. A further pass found
     the same `=== 'cut-at-head'` in a third site and the same zero-byte assumption in four, spread across both
     files.
     Two duties follow. Assert the predicate the NAME states (`both subjects were cut, by the same reason, and
     the reason is not an upstream error`), never one enumerated value a legitimate vehicle change can
     invalidate. And before declaring such a guard fixed, ENUMERATE EVERY PLACE IT LIVES -- comparator, verifier,
     recompute block, per-leg assertion, fixture and selftest -- because a guard is a claim about the artefact,
     and several files make the same claim. A green reached by fixing one copy is a green whose other copy is
     still wrong, and the diagnostic a reader trusts may come from the copy nobody edited.

103. **BEFORE SPENDING A RUN, COMPARE THE FIELDS THE PRODUCER WRITES AGAINST THE FIELDS THE CONSUMER READS, IN THE
     SAME ARTEFACT.** On the Q19 framing lane, THREE of seven dispatches were spent on defects that this comparison
     exposes in seconds, with no CI:
       1. `releasedBytesUnderCut` was mapped from `releasedAtCut`, which is 0 BY CONSTRUCTION for a cut-after-bytes
          run, while the leg file carried `releasedBytes: 349`. The artefact published `0` beside two rendered
          content states, and the verifier -- correctly -- refused it.
       2. `hop.anyCut` was published only as `cut`, so every check asking for `anyCut.gotavern` read `undefined` and
          reported "the cut did not happen" while the leg file recorded `anyCut: "cut-after-bytes"`.
       3. The four partial-text guards read `postSend.renderSnapshots`, a field the abort leg NEVER POPULATES; the
          rendered content is written to `streamState.contentStatesAtCut` / `textAfterCut` instead.
     Each was a judge reading a field the producer does not write -- or writing a field the consumer does not read --
     and each cost a dispatch to discover. The comparison that finds them is mechanical: take the artefact the
     comparator PUBLISHED and the leg files the probe RECORDED, and for every field a guard reads, print both
     values side by side. A field present on one side and absent or zero on the other is the defect, and it is
     visible without a browser, a runner or a queue.
     THE RUN IS THE MOST EXPENSIVE INSTRUMENT HERE and the least precise: it reports a truth-functional verdict
     forty minutes after the fact, while the comparison reports the DISAGREEMENT that produces it. Run the
     comparison FIRST, every time a guard's input changes -- and when a run comes back red on a guard whose input
     was never checked, the comparison is the first thing to do, not the fifth.
     The corollary is the same discipline as 102 one layer down: 102 says a guard lives in several places; this
     says the VALUE a guard reads crosses a boundary between two artefacts, and the boundary is where they disagree.

104. **THE RACE DETECTOR CANNOT RUN ON THE DEVELOPMENT HOST, SO IT RUNS IN CI — AND WHAT IT FINDS IN A TEST PEER IS
     STILL A DEFECT.** Measured 2026-10-29 on windows/arm64: `go test -race` answers "-race is not supported on
     windows/arm64". Before that day NO gate had ever run it, so the whole tree's concurrency was unverified by
     construction. `ci.yml`'s `race` job now runs `go test -race -count=1` over the packages that own shared mutable
     state (`internal/server`, `internal/outbound`, `internal/fsretry`, `internal/startup`, `tests/egressguard`), with
     CGO on in that job only, because `-race` needs it on linux/amd64 while every artifact stays `CGO_ENABLED=0`.
     Its first two executions found SEVEN findings, all in TEST code and all one shape: an in-process `httptest`
     peer's handler records each request into `peer.seen` under `peer.mu`, and the test then reads `peer.seen`
     directly. There is no happens-before edge the detector can see between the handler goroutine's write and the
     test goroutine's read -- crossing a socket is not a Go synchronisation primitive -- so a request still in flight
     at subtest cleanup, or a handler that outlives its test, appends while the assertion is reading. The fix is a
     `recorded()` accessor that copies the slice under the same mutex, used at every read site; a locking accessor
     called from inside an already-locked region would deadlock, so those sites keep using the mutex directly.
     Two consequences to apply. A peer's slice is SHARED STATE, not test-local data: treat every fixture peer like a
     production cache. And a red from this job is never "just tests" -- it means the measurement could have reported
     a value that was being changed underneath it, which is the same class as a guard reading a field the producer
     does not write (rule 103). Fix the harness, keep the gate, and never disable the detector to get green.
## The collaboration and privacy contract (current, 2026-10-26)

This section states how work on this repository is organised NOW. Where it conflicts with an older sentence
elsewhere in this file or in `HANDOFF.md`, this section wins and the older sentence is to be corrected rather
than cited.

1. **Read order.** `GOAL.md` (the locked goal), then this file's rules, then `ARCHITECTURE.md`, then
   `docs/SEMANTIC-COMPATIBILITY.md`, then `docs/goal-scorecard.md` (the evidence ledger), then
   `docs/development-loop.md` (what runs where). A report that cannot answer "does this move us toward
   `GOAL.md`?" is rejected (rule 53).
2. **The native long-term goal is `GOAL.md`.** Nobody re-derives it in a branch, and its milestone ladder
   (M0..M5) is the only statement of order. A lane that finds the goal wrong says so and changes `GOAL.md` in
   its own commit with the evidence that moved it.
3. **The 8-slot lane model: one lead and seven lanes, one owner per area.** A lane owns an AREA (rule 39), not
   a set of files in flight, and two lanes never own the same area. The lead integrates; a lane does not
   merge another lane's work.
4. **What is allowed locally, and what is not.** Editing files, `git`, reading code and fixtures, and
   `node --check` on one file just written. Everything that compiles, boots a server, drives a browser,
   records a fixture or runs a suite happens in GitHub Actions. The ONE revision to that rule is §5 below.
5. **The narrow revision: LOCAL EXECUTION of the user's originals, never transmission.** The older wording
   ("no local probe at all") is SUPERSEDED for one purpose only — qualification against the user's real
   originals — because the originals are the oracle and they may not leave the machine, so a public CI run
   can never be the gate for them. The revision authorises: copying the originals into an ISOLATED work
   directory, executing them there against a locally built GoTavern and a locally booted pinned Node, and
   recording the OBSERVATION (counts, hashes, pass/fail, differences) in a text report.
   It FORBIDS, without exception: transmitting the originals, or any capture derived from them — request
   bodies, screenshots, traces, DOM dumps, provider requests, logs containing their content, or any
   REVERSIBLE derivative — to any remote (a branch, a workflow, an artifact, an issue, a paste, a model
   endpoint). It also forbids inferring the authorisation: it covers the originals and nothing else.
   It does NOT authorise unrelated local full builds, a local substitute for any public gate, or a local
   result quoted as a gate. The egress side is provable from the PUBLIC side instead: the packaged gate in
   Actions asserts that the release artifact and the repository contain no original and no unmarked
   derivative (rule 56, `tools/check-fixture-watermarks.mjs`).
   **Status: NOT YET DEMONSTRATED.** The channel is written as constraints because the user requires it to
   exist; no run in this repository has yet exercised it, and no claim in any report may cite it as though
   one had. Its first demonstration is a dated entry in `docs/goal-scorecard.md`'s ledger.
6. **The evidence standard.** A capability is claimed only with an artefact a reader can open: a run quoted
   as `workflow name + run id + conclusion` (rule 55), the step inside it, and the assertion the claim rests
   on — or a committed file. A red run may support a claim ONLY for a step that was green inside it, and the
   row must say the run was red IN PLACE. A row that cites a run whose commit is not an ancestor of the
   commit it describes is not evidence. `docs/goal-scorecard.md` is the single ledger and
   `internal/fixtures/documents_test.go` enforces all of this mechanically.
7. **Recovery.** When a checkout, a commit or a file is damaged: STOP writing; capture the evidence read-only
   (`git show`, `git cat-file`, `git diff`) into a location outside the repository; restore BY BYTES and verify
   with `git hash-object` (rule 57); and never "fix" a tree with `git reset`, `git clean`, `git checkout -- .`
   or `git add -A` while other work may be in flight. A damaged file is repaired from its bytes, never
   re-saved by an editor.
