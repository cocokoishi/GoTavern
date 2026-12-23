# Beta 2 release verification

[GoTavern v0.1.0-beta.2](https://github.com/cocokoishi/GoTavern/releases/tag/v0.1.0-beta.2) is the **current stable release**.
GitHub first published it as a prerelease on 2026-12-23 at 01:27:14 UTC.
At 03:13 UTC the same release became GitHub’s [Latest](https://github.com/cocokoishi/GoTavern/releases/latest).
All seven asset IDs, file sizes and digests stayed the same. The public
`latest/download` links served the six archives and checksum file listed below.
The [tagged source](https://github.com/cocokoishi/GoTavern/tree/v0.1.0-beta.2) is [`75506bc7cf3c`](https://github.com/cocokoishi/GoTavern/commit/75506bc7cf3cfee6e8c72f1be5e5e68ca89336ee).
The baseline is [SillyTavern 1.19.1](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17).
The [installation guide](../INSTALLATION.md) covers updates, testing on a copy and rollback.

## What passed

All 14 entries in the [release manifest](../release-manifest.json) passed on that
commit, including all 35 required jobs. The last column identifies the Actions attempt that supplied the verdict.
The job counts below include only the names that the manifest requires.

| Workflow | Actions run | Required jobs | Attempt |
|---|---|---:|---:|
| GoTavern CI | [51182468712](https://github.com/cocokoishi/GoTavern/actions/runs/51182468712) | 8 | 1 |
| Browser differential | [51182483842](https://github.com/cocokoishi/GoTavern/actions/runs/51182483842) | 1 | 1 |
| GoTavern real-UI oracle differential | [51182490131](https://github.com/cocokoishi/GoTavern/actions/runs/51182490131) | 1 | 1 |
| Third-party extension compatibility | [51188216969](https://github.com/cocokoishi/GoTavern/actions/runs/51188216969) | 8 | 1 |
| GoTavern smoke metrics | [51182500941](https://github.com/cocokoishi/GoTavern/actions/runs/51182500941) | 2 | 1 |
| GoTavern whole-session differential | [51182505720](https://github.com/cocokoishi/GoTavern/actions/runs/51182505720) | 1 | 1 |
| GoTavern world-info slot ordering | [51182511054](https://github.com/cocokoishi/GoTavern/actions/runs/51182511054) | 1 | 1 |
| GoTavern release qualification | [51182516459](https://github.com/cocokoishi/GoTavern/actions/runs/51182516459) | 5 | 1 |
| GoTavern Docker image | [51182522541](https://github.com/cocokoishi/GoTavern/actions/runs/51182522541) | 1 | 1 |
| Helper state differential | [51182529121](https://github.com/cocokoishi/GoTavern/actions/runs/51182529121) | 1 | 1 |
| Combination journey differential | [51182533877](https://github.com/cocokoishi/GoTavern/actions/runs/51182533877) | 1 | 1 |
| GoTavern long-lived corpus qualification | [51182538966](https://github.com/cocokoishi/GoTavern/actions/runs/51182538966) | 1 | 1 |
| GoTavern Node stock tree round trip | [51182544377](https://github.com/cocokoishi/GoTavern/actions/runs/51182544377) | 1 | 1 |
| GoTavern drop-in qualification | [51182556528](https://github.com/cocokoishi/GoTavern/actions/runs/51182556528) | 3 | 1 |

The [ordinary replay](https://github.com/cocokoishi/GoTavern/actions/runs/51182550557), the
[archive rehearsal](https://github.com/cocokoishi/GoTavern/actions/runs/51182473566) and the
[mixed workload](https://github.com/cocokoishi/GoTavern/actions/runs/51182478422) also used that commit.
[Preflight](https://github.com/cocokoishi/GoTavern/actions/runs/51217521672) compared the workload and paired measurements
to the executable in the rehearsal archive. [Publication](https://github.com/cocokoishi/GoTavern/actions/runs/51217868511) repeated the
release checks for the actual tag.

### Earlier runs excluded from the verdict

- GitHub did not assign an Apple silicon runner in [51182495779](https://github.com/cocokoishi/GoTavern/actions/runs/51182495779). The extension suite ran again in full. The qualifying run contains the native reports and Linux shards from the same attempt.

## What was compared

The release includes 674 commits and 1,131 changed paths since
[Beta 1](https://github.com/cocokoishi/GoTavern/compare/v0.1.0-beta.1...v0.1.0-beta.2). The integration started at
[`85f54aa8c`](https://github.com/cocokoishi/GoTavern/commit/85f54aa8c540) and brought in 672 commits
across 1,127 changed paths, including previously separate branches.
These counts include merged history.

- **Files.** The tagged tree contains 205 active reference fixtures.
  Of these, 123 belong to the full oracle and 82 to the separate
  scoped recordings. The [manifest digests](../../upstream/manifests/) cover the original
  static files, installation defaults, generated assets and tokenizer data.
- **Linux reference run.** [Oracle job 158086544985](https://github.com/cocokoishi/GoTavern/actions/runs/51182468712/job/158086544985)
  executed all 123 declarations from 118 scripts twice.
  All 246 executions reported a launch count, totaling 778 direct
  stock server starts. No fixture patch was produced. Focused diagnostic runs can
  execute a selection once. They do not contribute to this double-run total.
- **Provider requests.** The [coverage report](../surface-coverage.md) and tagged recordings
  contain 25 provider sources, 262 wire scenarios and
  263 requests. Browser comparisons cover 15 sources for generation,
  15 for streaming and 15 for cancellation.
  The end-to-end check with a complex preset covers one provider.
  [The two additional file presets](oracle.md#editing-file-presets) exercise prompt
  edits on a single provider.
- **Scope.** These comparisons use local peers and public fixtures. They do not
  qualify every model, live account, preset or extension combination.

The following timings come from the two executions of each of the five slowest
declarations. Parallel runs overlap, so the sum across all declarations
(15,944.1 seconds) exceeds wall time.

| Reference probe | First run (s) | Second run (s) |
|---|---:|---:|
| provider wire | 4,705.7 | 4,401.6 |
| provider stream termination and redirects | 111.8 | 110.3 |
| openai generate video | 105.7 | 102.0 |
| google video | 95.9 | 87.7 |
| sd zai | 75.2 | 75.4 |

## Eight accounts and restart

The Linux amd64 machine ran 5,191 mixed workload cycles
for 3,600.5 seconds. It recorded 193,808 HTTP requests with no reported errors,
66,440 static reads and 2,784 persistence checks.
The largest gap between cycles was 0.96 seconds.
One process served the entire window and stopped cleanly. All eight accounts
retained their 66-message histories.

| Observation | First | Median | Last | Peak sample |
|---|---:|---:|---:|---:|
| Resident memory (KiB) | 48,024 | 55,024 | 58,528 | 62,228 |
| Open descriptors | 24 | 40 | 40 | 42 |

The table uses 347 samples. A separate two-process restart check
compared the settings and chat bytes of eight accounts in four phases, including
a cold read and a second save. A bounded run cannot exclude slower leaks.
[Startup and request measurements](../performance.md) used another workload.

| Report | SHA-256 |
|---|---|
| Raw mixed workload | `1914d4dd97ee511093d55ed6fa9ad038991fd8eb4801e4d8edee5db9d18a1d47` |
| Restart | `c4e42fcc22f8b26a522856637238b296d4da4fb01f3ae5612d3055d9a46651f1` |

## What users download

The published archives passed [installation checks](https://github.com/cocokoishi/GoTavern/actions/runs/51218623401)
on Linux and Windows. All six downloads were checked against the
[archive checksums](checksums.txt). Use that list to verify a download
before extraction.

The [file inventory](archive-members.tsv) compares the six downloads with
the corresponding packages from the [rehearsal](https://github.com/cocokoishi/GoTavern/actions/runs/51182473566).
All 168 files matched by relative path, size, permission bits and SHA-256.
All 168 modification times changed, and each compressed archive has a
different digest from its rehearsal copy. The inventory shows tar times in
UTC and ZIP times as stored, without assuming a time zone. It omits directory
entries and strips the leading `./` from tar paths.

The digests below identify **extracted executables**.

| Archive | Archive bytes | Executable SHA-256 |
|---|---:|---|
| `gotavern-darwin-amd64.tar.gz` | 62,665,101 | `66369e4d2e85901dc08754c0a38a9781db8dae55dc19dda69b66a6ef54090171` |
| `gotavern-darwin-arm64.tar.gz` | 62,242,898 | `53d96f566431a68f327b373fca070b0177ad5f9d4ca3f48b1518b80f4e3da02c` |
| `gotavern-linux-amd64.tar.gz` | 62,555,830 | `31e265fb49a1f1c069e267ae1e38e25ca7ea127057591563b662605985b3bbb8` |
| `gotavern-linux-arm64.tar.gz` | 61,632,824 | `1c8b3c13ed24c75cdd6988f3e8f492a6b6c11f5ce6d259c6fb9f4b7483810f16` |
| `gotavern-windows-amd64.zip` | 62,683,944 | `194f8302682e97f1f63490f13fc2057006eb1653bddaf6573aee5544545986e0` |
| `gotavern-windows-arm64.zip` | 61,700,875 | `26a72b3e5e0cabf11bc2e7afe7b301e0fbb19afb19153eb3cb48a35041672b31` |

The [standalone tag check](https://github.com/cocokoishi/GoTavern/actions/runs/51217868526/job/158200251344)
built and tested the image. After GitHub published the archives, the
[release job](https://github.com/cocokoishi/GoTavern/actions/runs/51217868511/job/158202373340) published
`ghcr.io/cocokoishi/gotavern:v0.1.0-beta.2` for Linux amd64.
The registry returned `sha256:64e8f01f8ccd152bb9fccbef8c9f0a86a73ffc4ada4e8539915bab62487878d9`. The initial prerelease left the defaults unchanged.
Promotion moved Docker `latest` to this same manifest without rebuilding it.
The versioned `v0.1.0-alpha.20` image retained its original digest.
The [Dockerfile](../../Dockerfile) builds its own executable. Its SHA-256
was `bcf794b82aaacd7f8b34cee02e51ed4ee574ee6000c74de874341fe821e91397`.
The paired timings apply to the Linux archive.

The [public extension and image check](https://github.com/cocokoishi/GoTavern/actions/runs/51218765177) downloaded
the Linux archive from the release page, verified its SHA-256 and ran
the enclosed executable with all 20 extensions. The two servers delivered
4 replies across the four sessions, reopened the same chats after
both restarts and passed all 22 comparison checks. The same workflow
started the published container and verified both the Go build identity
and the upstream version visible to browsers.

### Verification after promotion

The [published installer check](https://github.com/cocokoishi/GoTavern/actions/runs/51235972193)
passed on Linux and Windows. Without a version argument, `install.sh` downloaded
Beta 2 through `releases/latest`, checked its digest and installed that build.
PowerShell installed Beta 2 by tag and verified the default release. Both
servers returned the token counts shown below.

The [published extension and container check](https://github.com/cocokoishi/GoTavern/actions/runs/51235976643)
resolved the public redirect and pulled the same image digest for Beta 2 and
`latest`. The Linux archive passed all 22 checks with 20 extensions, four
replies and two successful chat reopens. The two promotion checks ran from
[the updated release policy](https://github.com/cocokoishi/GoTavern/commit/2b8c1797fb4f67fbfa16569d1ad0119b5eb78d35)
against the original public files.

### Installer measurements at first publication

The [pre-promotion installer run](https://github.com/cocokoishi/GoTavern/actions/runs/51218623401) exercised the two scripts
over HTTPS. The scripts matched the tagged versions byte for byte. At that time, with no
version supplied, `install.sh` installed `v0.1.0-alpha.20`. With the explicit
Beta 2 version, both installed servers returned token IDs. The table shows
the number of IDs returned for the test text on each platform. Each matched
the response's own count. The two test sentences differ.

| Installer and platform | Llama | Mistral | GPT-2 |
|---|---:|---:|---:|
| Shell on Linux amd64 | 23 | 23 | 22 |
| PowerShell 5.1 on Windows amd64 | 22 | Not exercised | 21 |

## Browser and data compatibility

All 32 [Chromium reports](https://github.com/cocokoishi/GoTavern/actions/runs/51182550557)
from the ordinary replay name the tagged commit and the SHA-256 of the
published Linux amd64 executable. The same workflow tested stock installations
on Linux, Windows and macOS ARM64. Each preview package retained nine existing
tokenizer files and added fourteen. The three executable hashes match the
release. The native launch checks in the tag workflow used the actual
release archives.

The [first attempt at the preset case in a push run](https://github.com/cocokoishi/GoTavern/actions/runs/51182452088/job/158080171987)
exported before the last save completed. It failed the temperature check.
The [retry](https://github.com/cocokoishi/GoTavern/actions/runs/51182452088/job/158106856979)
and the successful dispatch above retained the expected hashes in both phases.
The [supplemental Chromium job](https://github.com/cocokoishi/GoTavern/actions/runs/51185513905/job/158090858367)
passed in **GoTavern Lane CI 51185513905, which failed overall**. The
[workflow count check](https://github.com/cocokoishi/GoTavern/actions/runs/51185513905/job/158090858863)
detected the temporary rehearsal job (75 jobs instead of 74). After its
removal, [GoTavern Lane CI 51186673177](https://github.com/cocokoishi/GoTavern/actions/runs/51186673177/job/158094908992)
passed. Neither run contributed to the 14 required workflows.

The experiment used the same released executable and a
[later browser driver](../../tools/scoped/browser-openai-preset-export.mjs).
Pausing the last save yielded the same 24-byte file
on both servers. After the update both yielded 9,266 bytes.
[Wait for the update notice](oracle.md#export-after-rename) before exporting.

The [stock installation check](https://github.com/cocokoishi/GoTavern/actions/runs/51182544377)
traced 187 steps across a 1,044-file installation.
Separate comparisons in that workflow covered 31
compression and header cases and 43 translation cases.
Header names are case-insensitive. Captured values, repeated fields in
their original order and request-body digests are checked independently.

The [UI run](https://github.com/cocokoishi/GoTavern/actions/runs/51182490131) added 34 characters,
bringing the total to 35. The installation contained
73 character chats, 10 group chats and
1,295 messages. All message records came from UI turns.
Each server started on its own verified copy. Both reopened their data,
then read a copy written by the other server. The source tree retained the
same digest across all 1,003 files. All 28 checks passed across browser
state, HTTP, provider traffic, disk state and restarts. The comparator rejected
53 targeted changes and accepted 15 expected variations.
The 14 files in the evidence archive include the six raw reports.
The temporary installations stayed on the runner.

In the [provider tests](https://github.com/cocokoishi/GoTavern/actions/runs/51182483842), the recording peer
saw 60 paired browser runs across 15 sources. All
66 requests per side matched in method, target, raw body
and SHA-256 (444,662 bytes per side). We compared all recorded
fields, including the header names on 22 requests.
Every cancellation run recorded a client disconnect on both servers.

The same run also compared new reports with the historical snapshots.
31 differed, 5 had no historical file,
and the asset report matched its snapshot. For example, the OpenAI
streaming drive’s `streamFrameCount` setting changed from 8 to 14.
The current [coverage matrix](../generated/coverage-matrix.json) and
the regenerated one differ only in the description of the OpenAI peer
and the corresponding note count. The provider results above compare
the two live servers under identical inputs.

[The preset run](https://github.com/cocokoishi/GoTavern/actions/runs/51182483842)
measured two adjacent context limits with the original frontend.
Both servers sent identical provider bytes at each limit. The shared
token counts agreed. Extra calls are tracked independently of the counts.

| Context | History retained | POST bytes | Shared count requests | Repetition differences | Only Node / only Go |
|---:|---:|---:|---:|---:|---:|
| 4,260 | 12 | 14,581 | 67 | 6 | 0 / 0 |
| 4,259 | 11 | 13,138 | 67 | 6 | 0 / 0 |

Negative controls changed a token count while preserving the final provider
bytes, removed a required response field and restored the original. The
comparison refused the first two changes for different reasons. The
[display checks](oracle.md#displaying-a-card-and-changing-the-background)
used the live gallery and selected persona. 29 thumbnail
encodings differed from Jimp. Chromium decoded all 58 captured
thumbnail responses. Each matched the length and digest of the HTTP body,
and all 29 pairs matched in dimensions.

The [individual extension tests](oracle.md#checking-the-first-completion)
compared 40 pairs of first completions across the 20 locked extensions.
The bodies matched byte for byte (321,751 bytes per side).
All 20 cancellation pairs included a Stop click, a browser
event and a peer disconnect on both sides. The [aggregate job](https://github.com/cocokoishi/GoTavern/actions/runs/51188216969/job/158118666410)
rebuilt the comparisons from the raw reports. It rejected 10
altered records and accepted the originals. The complete request lists
matched in all 40 comparisons. Including model lookups and follow-up calls,
each peer recorded 64 requests and 351,867 body bytes in the same order.

Rows with failed comparison guards, list differences or page errors follow.
The two values in each cell refer to Go and Node, respectively.
[Follow-up limits](oracle.md#follow-up-generations) explain why a second
completion may outlive the observation window.

| Extension | Mode | POSTs | Returned to idle | Page errors |
|---|---|---:|---|---:|
| `st-stepped-thinking` | nonstream | 3 / 3 | yes / yes | 1 / 1 |
| `st-stepped-thinking` | cancel | 1 / 1 | yes / yes | 1 / 1 |

The [locked extension tests](https://github.com/cocokoishi/GoTavern/actions/runs/51188216969)
compared all 20 extensions together and six pairs. Each comparison passed
22 checks. The 28 reports contain 13,972 browser requests. The browser
verified the saved message after each of 14 restarts.
All 28 replies matched a new completion at the local peer,
including 4 with Narrative Agent’s relay enabled. In the
separate overhead measurement, both extended profiles logged two 404s
for the SimTracker default prompt and a Copilot session file, and one blocked
GitHub request. Online services were outside the comparison.

The separate [extension soak](oracle.md#counting-extension-traffic) ran for at least
30 minutes per server, then two more after restart. All 27 checks
passed. The counts below combine both phases. A retry counts as part of its original
turn. The browser clicked the visible Stop control during generation and observed
the event and an idle page. Provider disconnection is tested separately.

| Server | Turns | Send retries | Stops | API replies | HTTP 4xx or 5xx on the API | Page errors | Error logs |
|---|---:|---:|---:|---:|---:|---:|---:|
| GoTavern | 132 | 0 | 44 | 5,897 | 0 | 43 | 1,384 |
| SillyTavern | 140 | 0 | 46 | 5,946 | 0 | 46 | 1,429 |

The [relay check](oracle.md#matching-a-reply-to-the-local-provider) linked
272 new replies to the local peer. The browser checked the saved
user marker after 61 reloads and restarts. These counts
cover delivery of the relay response. The next writing stage requires a
specific placeholder from a model and remains outside this check.

Narrative Agent ran before Horae on 49 Go sends and 0 stock
sends in the timed drive. The [order affects the prompt](oracle.md#why-the-relay-request-can-change-size).
In the [separate controlled run](https://github.com/cocokoishi/GoTavern/actions/runs/51188216969/job/158106517934)
the relay ran first on both servers. Both streaming requests matched in
method, target, all 8 recorded headers, 12,223 body
bytes and body digest. This held before and after restart. The verifier
rejected 14 changes in each phase.

All page errors in these four captures began with `Generation was aborted.`
or `Clicked stop button`. The console also logged extension failures.
Tavern Helper was absent from this 20-extension profile. The Go and stock
consoles reported `TavernHelper is not defined` 721 and
751 times. The RPG parser logged a missing tracker result
264 and 278 times. Character Memory reported
a missing OpenRouter key on both sides. The offline replies do not
demonstrate tracker extraction or access to an external model.

An API reply is a same-origin request to `/api/` that received headers.
Aborted requests without headers remain in the raw records.

| Independent check | Result |
|---|---|
| [History selection](oracle.md#choosing-the-saved-conversation-after-a-reload) | 33 steps, four completion requests and eight snapshots per server. Both chat files retained their original digests. The comparison rejected 22 alterations |
| [World binding](oracle.md#linking-a-world-to-the-intended-card) | Character and world matched the saved PNG. Five invalid observations were rejected |
| Helper rendering, generation and two file presets | 11, 13 and 18 altered reports rejected, original reports accepted. The 20 requests across eight legs matched the earlier stock captures |
| Helper state and restart | 30 checks passed and five changes rejected |
| Combined journey, full profile | 261 checks matched and 58/58 controls succeeded |
| Desktop extension lifecycle | Three native targets, two extensions and 24 reports. All 11 negative controls succeeded |
| [Linux verification](https://github.com/cocokoishi/GoTavern/actions/runs/51182468712/job/158080246207) | 381 oracle citations resolved across 15 documents |

## Remaining limits

- The [private-installation requirement](../../GOAL.md) remains **not met**
  (`PRIVATE_NOT_RUN`). No private installation or reversible capture was
  used in the public runs.
- The [preview ledger](../compatibility-matrix-1.19.1.md) retains two OPEN
  entries for that earlier evidence set. For this build, use the distinct
  [whole-session run](https://github.com/cocokoishi/GoTavern/actions/runs/51182505720),
  publication and install checks above. The historical ledger remains scoped
  to its own observations.
- In the combined session, the first Go drive recorded 4
  scroll-handler errors and stock recorded 4. See the
  [extension report](oracle.md#combined-session-with-22-extensions).
  Plugin-dependent features and in-process local inference remain outside
  the supported backend. Offline browser checks cannot qualify live services.
- Tests cover application-level writes and restarts. Back up every data root
  before switching runtimes. There is no guarantee against device failure
  or power loss.
