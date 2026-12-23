# Comparing the two SillyTavern pins

The active reference is [SillyTavern 1.19.1](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17).
The sealed [1.19.0 version response](../../tests/oracle/1.19.0/version-wire.json) remains available to reproduce older results.
The [ledger](../compatibility-matrix-1.19.1.md) describes what each capture covers.

## What the comparison measures

There are 123 full recordings per version. The [paired check](../../tests/oracle/paired-pins.test.mjs)
compares the bytes on both sides of exactly one baseline block. It preserves whitespace, member order,
raw request targets, headers, lengths and body digests. **112 pairs match** outside the pin, including
the 262 scenarios in [provider-wire.json](../../tests/oracle/1.19.1/provider-wire.json).
A change to those bytes requires a new review even if the registry digest is updated.
The remaining 11 pairs have the following differences.

| Recordings | Difference observed in 1.19.1 | What checks it |
|---|---|---|
| account-admin | Deleting an unknown handle changed from 204 to 404. A second deletion after keeping the directory also returns 404. | [Stock deletion path](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/endpoints/users-admin.js#L219) and [Go replay](../../internal/server/account_admin_test.go) |
| account-backup | Six additional observations use a retained directory. Admin gets 404, or 403 with backups disabled. The guest gets 403 in all three configurations. | [Stock backup path](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/endpoints/users-private.js#L156) and [Go replay](../../internal/server/account_backup_test.go) |
| stats-init | The active probe also checks an independent restart. | [Startup replay](../../internal/startup/statistics_test.go) |
| account-session, basic-auth, host-whitelist, per-user-basic-auth | Successful version responses carry the new agent, version, revision and commit date. Raw validators and body hashes change with the payload. | [Version bytes](../../tests/oracle/1.19.1/version-wire.json), [focused login](../../tests/oracle/1.19.1/app-basic-auth.json) and full HTTP replays |
| frontend-static | The outside-public input is the exact package.json from each checkout. Recorded HTTP responses agree. | [Static replay](../../internal/server/static_test.go) |
| fresh-start, runtime-roundtrip | New version identity and eight webpack paths per stock snapshot. | [Six-step handoff](../../internal/startup/runtime_roundtrip_test.go) and the independently recorded fresh-start tree |
| horde | 46 recorded client-agent header values contain the new version. | [Go replay against the recording peer](../../internal/server/horde_generation_test.go) |

## Evidence trail

[Linux run 50997440481](https://github.com/cocokoishi/GoTavern/actions/runs/50997440481)
recorded the last 87 new files, using 83 scripts with four additional modes. The job stopped
at its uncommitted-output check. The patch supplied only new files, each verified against its Git blob ID.
Both sets are [sealed independently](../../tools/oracle/evidence-profiles.mjs). The 1.19.1 directory
also contains 82 focused recordings. An available recorder, a recorded response, a matching Go replay
and a release qualification each answer a different question.

The [negative control](../../scripts/check-active-observations.sh) substitutes old observed bytes
under the new version header in a detached checkout, requires the four named failures, copies the
original files back, and runs the same tests again with Go caching disabled.
The [formal preflight](../beta2-release-preflight.md) verifies the separate candidate and package checks.

### Reading the launch count

A probe can start more than one stock process. The Linux sweep records a launch count
for each fixture and attempt from [the recorder process](../../tools/oracle/count-launches.mjs).
An execution count alone cannot establish how often Node actually started.
[Run 51041468014](https://github.com/cocokoishi/GoTavern/actions/runs/51041468014)
ran the translation and persona data URL recorders once each. Both reported one launch.
The combined re-record patch was empty.

The [earlier double sweep](https://github.com/cocokoishi/GoTavern/actions/runs/51018323038)
ran all 246 attempts. Both repetitions of backup listing and redirect aliases failed
before writing their files. Each script had passed a versioned path to a helper that
expected a historical name. The two scripts now use their explicit version once.
[The focused replay](https://github.com/cocokoishi/GoTavern/actions/runs/51049099221/job/157619232508)
observed 11 ordered backup steps with zero outbound calls per step, and 111 requests
across 50 redirect aliases. It recorded one launch for each script and a zero-byte patch.
Only a full double sweep can establish repeatability for all 123 declarations.

## Reproduce a scoped result

The ordinary compatibility workflow runs two common batches on each pin. The [first run on main](https://github.com/cocokoishi/GoTavern/actions/runs/51023503406) tried to fetch Go modules after the network was isolated. The [preparation step](../../scripts/prepare-profile-replay.sh) now downloads and verifies the modules first, then builds the round-trip helpers inside the same loopback-only environment as the recorders.

In [run 51024103327](https://github.com/cocokoishi/GoTavern/actions/runs/51024103327) at `794871be` the three recording jobs reported the following file counts. Each recorded digest also matched its committed blob. The two versions share scenarios, so these are counts of observations against a particular reference.

| Reference | First batch | Second batch | Additional active-only cases |
|---|---:|---:|---:|
| 1.19.0 | 32 | 18 | — |
| 1.19.1 | 32 | 18 | 19 |

## Diagnose a browser comparison

A full [real-UI run](../../.github/workflows/real-ui-oracle.yml) creates a corpus on stock, then records six legs across the initial session, restart and return to the other server. To check a comparator change against those exact bytes, dispatch `mode=replay` with the original numeric `source_run`. The workflow checks the source workflow, selection, commit, artifact ID and digest. It accepts just the six JSON captures. Only `mode=all` can satisfy the release manifest.

- [The older transport](https://github.com/cocokoishi/GoTavern/actions/runs/51015420084) sent only gzip. [Replaying its captures](https://github.com/cocokoishi/GoTavern/actions/runs/51021271334) failed `wire-headers-equal` after the comparison began checking the full compression offer.
- [The corrected transport](https://github.com/cocokoishi/GoTavern/actions/runs/51018328789) matched all five layers, including all 11 HTTP provider requests per subject across the initial session and restart. The job stayed red because two controls made no change and one removed the entire model URL.
- [The repaired controls](https://github.com/cocokoishi/GoTavern/actions/runs/51024636303) replayed the latter six files unchanged. All 53 expected failures and 15 accepted variations behaved as specified. The checker also required every one of the 42 Go token-count responses to report exact tokenization from `src/tokenizers`. Removing an endpoint, changing a paired count, omitting an exactness header and changing a creation clock have distinct checks.

The [first full run with all 68 controls](https://github.com/cocokoishi/GoTavern/actions/runs/51021277882)
matched on every comparison but the final check rejected `selection.dispatch=local`.
The namespace had dropped the public Actions event name. [Run 51030660406](https://github.com/cocokoishi/GoTavern/actions/runs/51030660406)
at `b4cfbfd5` forwarded the event while keeping credentials out. The verifier accepted the full
`workflow_dispatch`. Its 1,002-file stock corpus included 34 characters, 73 chats and 1,295 messages.
All five layers matched across the six legs. Each subject made six provider requests in the
initial session, five at restart and five when it reopened the other server's data. All 68 controls passed.
The corpus was built through the stock UI. It does not meet the private-installation requirement in GOAL.md §14.

### Replaying a UI run

Download `a19-real-ui-oracle-evidence` to inspect the six reports under
`legs/`. The root contains the corpus manifest, comparison, control
results and release verdict. Use `a19-real-ui-oracle-scratch` to diagnose
a failed setup. Its round reports and action logs can explain a failure
before the Go server even starts.

The [earlier run](https://github.com/cocokoishi/GoTavern/actions/runs/51030660406)
included the same 3,932 files from temporary profiles in both downloads.
In [run 51075703488](https://github.com/cocokoishi/GoTavern/actions/runs/51075703488)
the combined size fell from 284.4 MB to 2.3 MB. Both ZIPs omitted the profiles.
[Replaying the six reports](https://github.com/cocokoishi/GoTavern/actions/runs/51081914275)
reproduced all 53 rejected changes and 15 accepted variations. The replay
checks the saved observations without starting either server.

### Linking a world to the intended card

[Setup failed on stock](https://github.com/cocokoishi/GoTavern/actions/runs/51074413818)
at `character-bound-world-r1`. In `round1/console.json`, the world selection
preceded `character_editor_opened`. The [stock chat loader](../../upstream/public/script.js#L7683-L7700)
adds the greeting before populating the editor. The [world selector](../../upstream/public/scripts/world-info.js#L6097-L6126)
uses the active form, so a greeting alone cannot identify the write target.

The [setup check](../../tests/browser/a19-corpus-journeys.mjs) waits for the
selected card, world picker and edit form to agree. It calls the original
handler once, checks the in-memory link, then decodes the stored PNG.
[Run 51078066977](https://github.com/cocokoishi/GoTavern/actions/runs/51078066977)
at `ebc35e26` recorded the same card name and world on both surfaces.
The form was ready at the first observation. Five control changes verified
that the checks reject a stale avatar field, stale picker, empty UI link,
wrong saved card or empty link on disk.

## Check message order after a combined session

The [initial ordinary journey](https://github.com/cocokoishi/GoTavern/actions/runs/51023504750)
stopped at the completion check on both servers. The driver had declared a message-order step
and recorded it only for the extension profile. It also dropped the numeric suffix that distinguished
`COMB_TURN_1` from `COMB_TURN_2`.

In the [ordinary rerun](https://github.com/cocokoishi/GoTavern/actions/runs/51030608672) at `a81b4113`,
both servers completed 81 steps, received the same ten generation requests at the peer and saved
two matching chat projections. Each rendered 13 messages in order, with six marked user turns.
The restart pair and stock handback each sent another request. All 91 comparison checks passed.
The [controls](../../tests/browser/combination-journey-gate-selftest.mjs) removed a record,
reordered two real DOM IDs and swapped two user turns. Each failed `ordered-message-ids`.
The release workflow separately requires the full generated extension profile.

## Workers AI account selection

The [stock browser](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/openai.js#L7351)
reads a text field. The old driver treated it as a list. The new drive types an account ID
with surrounding spaces, reserved URL characters and a non-ASCII character. The recording
peer returns different `id` and `name` fields. Both pages must select the model by name
after the [stock model lookup](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/endpoints/backends/chat-completions.js#L2019-L2062).
The lookup and [generation](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/endpoints/backends/chat-completions.js#L2576-L2585)
must trim the account ID and encode it as one path component.

[The first isolated stream test](https://github.com/cocokoishi/GoTavern/actions/runs/51036572624)
failed `pagesHaveNoErrors` on both servers. The default Horde connection had attempted two
startup requests before the first click. Each test now gets a separate copy of the stock
settings with `main_api` set to `openai`. Onboarding stays enabled. The browser verifies that
both the selector and the loaded setting reflect that choice. Horde traffic fails the drive.

[The next run](https://github.com/cocokoishi/GoTavern/actions/runs/51039075853) recorded six
legs. With the same input, both servers sent a GET for models and one POST per drive. The
[streaming report](../../tests/browser/streaming-workersai-comparison.json) includes all 14
HTTP field values across the two requests. The recorder checks the ephemeral loopback authority
before replacing it and hashes the synthetic Authorization value. It keeps repeated fields.
Each streamed POST carried 7,423 bytes. The peer observed both connections close on cancellation.
The [non-streamed generation](../../tests/browser/generation-workersai-comparison.json) carried
7,424 bytes. The later isolated generation on the same revision reproduced its request exactly.
That [run](https://github.com/cocokoishi/GoTavern/actions/runs/51039184230) still rejected the
previously committed stream report, which lacked the account inputs.

[The combined check](https://github.com/cocokoishi/GoTavern/actions/runs/51041136345)
accepted the two updated reports. The [catalogue test](../../tests/browser/catalog.test.mjs)
changes ten observations per mode, including a decoded slash on both legs, an extra HTTP
field and a missing model lookup. The [same checks](../../tools/browser-evidence/account-route.mjs)
run before the [matrix](../surface-coverage.md) credits either surface. This tests the request
to a controlled peer. Live Cloudflare credentials, quotas and model availability remain outside it.

## Editing a conversation

The previous judge compared message counts across engines. In [run 50997673174](https://github.com/cocokoishi/GoTavern/actions/runs/50997673174)
both pages showed IDs `0, 1, 1, 2` after the first turn and both files held three messages.
At the time the driver reported success opening the card, no character was selected. The
welcome chat still contained two messages.

The [stock regex handler](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/extensions/regex/index.js#L1606-L1632)
waits for permission to use the card's embedded script. [Run 51041461614](https://github.com/cocokoishi/GoTavern/actions/runs/51041461614)
stopped before the first send with the permission still pending. The driver now confirms
that specific prompt on the synthetic card, observes the applied permission, and waits
for the corresponding `CHAT_LOADED` event. It also checks `isSwipingAllowed()` on the live page.

[Run 51044746552](https://github.com/cocokoishi/GoTavern/actions/runs/51044746552) recorded
33 ordered steps per engine. The first turn, right swipe, left swipe and edit each showed
three messages. The second turn, delete, `/sys` and third turn showed five, four, five
and seven messages respectively. At each point the rendered IDs and text matched the
selected JSONL file, including the seven messages after reload. The four completion
requests carried 712, 712, 835 and 930 bytes. All four digests matched, as did the model
lookup and the 38 HTTP field values across the five requests.

The eleven [controls](../../tests/browser/a15-gen-controls.mjs) in that run failed as intended, including
duplicating the same row on both legs and altering a request body without its digest.
The unmodified pair passed again. Run the Browser differential with `mode=editing` for
this check alone. The release requires `mode=all` with no source filter.

### Choosing the saved conversation after a reload

[Browser differential 51075693539](https://github.com/cocokoishi/GoTavern/actions/runs/51075693539)
failed on the stock leg. The page displayed seven messages but the final
disk scan found no transcript with the first turn. That report did not
record which files remained. It cannot establish whether a file was
replaced or removed.

[The diagnostic run](https://github.com/cocokoishi/GoTavern/actions/runs/51088474228)
recorded two page navigations. Both engines showed only the original
history in the picker. The disk scan found a separate greeting after
selection. The old judge also accepted a different file with identical
messages in both reports.

The [stock chat loader](../../upstream/public/script.js#L7634-L7707)
saves a fresh greeting before it emits `CHAT_LOADED`. The
[history handler](../../upstream/public/scripts/bookmarks.js#L688-L721)
closes the popup after it reopens a chat. The driver now waits for both
actions. It reloads once, checks that the menu lists the two exact file
names, and selects the edited history by its `file_name` attribute.
Within each leg, both SHA-256 digests must stay unchanged across selection.
File names contain timestamps, so we compare the messages and swipe
state between servers and verify file identity separately on each one.

[The first fix](https://github.com/cocokoishi/GoTavern/actions/runs/51089587112)
matched both files, but [a reduced menu](https://github.com/cocokoishi/GoTavern/actions/runs/51090452767)
still passed the judge. In [the corrected check](https://github.com/cocokoishi/GoTavern/actions/runs/51091095412)
both menus showed two entries. The 3,460-byte edited chat and the 294-byte
greeting kept their original digests on each server. All four completion
requests matched byte for byte. The judge rejected 22 alterations, including
a duplicate picker entry, a missing sibling, a changed digest and a failed
request after response headers. It accepted the original pair again.

## Tavern Helper in a selected chat

[Run 51048551932](https://github.com/cocokoishi/GoTavern/actions/runs/51048551932) compared
[Tavern Helper 4.11.3](https://github.com/N0VI028/JS-Slash-Runner/tree/837a6288135cde61522a9279173b98020f08807e)
on both servers. The [UI driver](../../tests/browser/helper-chat.mjs) selects the stock Seraphina
card, observes `CHAT_LOADED` and checks the character, avatar, chat ID and message order in the DOM.
A welcome page can already have messages before a user selects a character.

| Surface | Observation on each backend |
|---|---|
| Render and save | The frame decoded the character and thumbnail images. Three planted messages stayed in order. The fourth carried the rendered text and the selected JSONL file stored the variable counter at 1. |
| Generation enabled | The model lookup preceded two POSTs of 286 and 8,426 bytes. Both transcripts matched across the request targets, all 22 recorded HTTP field values, body bytes and digests. The selected model and unlocked context were visible before generation. |
| Generation disabled | One model lookup with six fields and no completion request. |
| Variables | Changing and deleting the value affected generation. The comparison checked the macro expansion, global scope, stored message value, fresh page and restart separately. |

The [render, generation and variable comparisons](../../.github/workflows/browser-differential.yml)
passed 14, 10 and 15 checks respectively. The [controls](../../tests/browser/helper-evidence-controls.mjs)
in [run 51107375943](https://github.com/cocokoishi/GoTavern/actions/runs/51107375943)
rejected 11 altered render records and 13 altered generation records before accepting the originals.
These include a duplicate lookup on both disabled legs and an altered header with unchanged body bytes.

Both servers ran on loopback. The driver fulfilled four jQuery dependencies with files in the
pinned public tree and checked jQuery 3.5.1 inside the message frame. Other CDN requests stayed
blocked. This exercise covers the selected workflows only. Scripts requiring Vue, a live CDN,
or an arbitrary Node server plugin remain outside this result.

### Waiting for the context limit

[Run 51092262517 failed](https://github.com/cocokoishi/GoTavern/actions/runs/51092262517/job/157765303686)
with different browser inputs. The Go leg still had a locked 4,095-token context at model
selection. Its preset request omitted the first example and measured 7,456 bytes.
The stock leg already had 2,000,000 tokens and sent 8,426 bytes. The disabled Go leg
also discovered models twice.

[Helper 4.11.3](https://github.com/N0VI028/JS-Slash-Runner/blob/837a6288135cde61522a9279173b98020f08807e/src/panel/optimize/maximize_preset_context_length/index.ts)
unlocks the context on the first settings update. That input can trigger
[another connection](../../upstream/public/scripts/openai.js#L6967-L6985).
[Playwright 1.56.1](https://github.com/microsoft/playwright/blob/v1.56.1/packages/playwright-core/src/server/frames.ts#L1370-L1380)
tests the return value of each poll immediately. An async function returns a truthy
Promise even when the condition is false. The driver now imports the module once
and polls its live settings synchronously. It records the context immediately before
entering the endpoint and again after discovery.

The [old comparison accepted a locked first reading](https://github.com/cocokoishi/GoTavern/actions/runs/51105477817/job/157811831706)
when the later one was correct. The [new comparison rejected it](https://github.com/cocokoishi/GoTavern/actions/runs/51107375943/job/157818283905).
In all four original legs the browser reported an unlocked 2,000,000-token context
at both observations. Request bytes matched the earlier pinned captures.

## Export after rename

**Wait for the Preset updated notification before exporting a renamed
OpenAI preset.** If you exported immediately, check the file for your
saved settings. Export again once the notification appears if they are
missing. A new filename in the menu does not establish that the update
has finished.

The [first automated run](https://github.com/cocokoishi/GoTavern/actions/runs/51182452088/job/158080171987)
expected `temperature: 0.41` and found the field missing. The
[separate candidate run](https://github.com/cocokoishi/GoTavern/actions/runs/51182550557/job/158080539908)
exported the same preset successfully. Both used the same Go build.

1. The [rename handler](../../upstream/public/scripts/preset-manager.js#L1069-L1079)
   saves the new name, removes the old one, writes the extension field and
   emits `PRESET_RENAMED`. It then clicks the OpenAI update button.
2. The [update](../../upstream/public/scripts/openai.js#L6901-L6905)
   [saves the full preset](../../upstream/public/scripts/openai.js#L4598-L4628)
   and replaces its in-memory values. Only then does the notification appear.
3. [Export](../../upstream/public/scripts/openai.js#L4850-L4891) clones the
   current in-memory entry. The earlier test checked the selected name and
   the delete response, both of which precede the final write.

A [targeted Chromium job](https://github.com/cocokoishi/GoTavern/actions/runs/51185513905/job/158090858367)
verified the [Linux rehearsal archive](https://github.com/cocokoishi/GoTavern/actions/runs/51182473566)
for `75506bc7` and ran the experiment on separate test copies. This job
passed. A separate job in the same workflow refused the temporary change
to its job count. The focused check used the rehearsal executable with a
later test driver.

| Timing | Stock Node 1.19.1 | GoTavern |
|---|---|---|
| Final save held, original name already gone | 24 bytes, only `extensions` | Same bytes |
| Update acknowledged, live temperature changed to 0.88 without saving | 9,266 bytes, saved temperature 0.41 | Same bytes |
| Stock reopened the saved preset | Same settings, different key order | Same result after switching back to stock |

The [driver](../../tools/scoped/browser-openai-preset-export.mjs)
retains both independent file hashes and checks that a sibling preset
does not change. The two controls hold only the final request and let
it proceed unchanged. The ordinary handoff runs without interception.
The sizes above describe this particular preset.

## Editing file presets

[Run 51054505763](https://github.com/cocokoishi/GoTavern/actions/runs/51054505763)
loaded two public fixtures through the response settings drawer on a fresh profile.
The [driver](../../tests/browser/file-preset.mjs) read the active order from the stock
prompt manager. SillyTavern uses [global order 100001](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/openai.js#L695-L699).
File A also contains an inactive 11-row order. File B prompted separately for embedded
regex and Helper scripts. The driver declined both and checked the resulting state.

| Preset | Prompts in file | Active order | Enabled rows | Before insertion | After insertion |
|---|---:|---:|---:|---:|---:|
| [A](../../tests/browser/fixtures/real/preset-a.json) | 105 | 98 | 56 | 21,200 bytes | 21,257 bytes |
| [B](../../tests/browser/fixtures/real/preset-b.json) | 119 | 115 | 39 | 31,086 bytes | 31,143 bytes |

On the same Seraphina chat, each server first listed models and then made two generation
requests. The intervening [Helper edit](../../tests/browser/real-preset-probe.mjs)
appended one prompt to the in-use preset and retained every prior identifier in order.
For each preset, the three request targets, methods, 22 field values, body bytes, lengths
and SHA-256 digests agreed across servers. Both generations returned the recording peer's
reply. Twenty-four marked prompts in A contributed through enabled rows even though the
prompt entries were disabled. Neither distinguishable unreferenced marker in B reached
the original request. The other two unused entries had empty bodies.

[Run 51105614471 failed](https://github.com/cocokoishi/GoTavern/actions/runs/51105614471/job/157815887770)
because changing both pre-connection readings for A to 4,095 tokens escaped the comparison.
The driver now awaits the [stock preset promise](../../upstream/public/scripts/openai.js#L5009-L5079)
and checks the [same two context readings](#waiting-for-the-context-limit) as the Helper drive.
[Run 51107423010 passed](https://github.com/cocokoishi/GoTavern/actions/runs/51107423010/job/157822094571)
all [24 checks](../../tests/browser/compare-real-preset-legs.mjs). The judge rejected
[18 altered inputs](../../tests/browser/file-preset-controls.mjs) and accepted the originals
again. One case changed the first completion and recomputed its length and digest while
leaving the second completion untouched.

Use the `preset-files` browser mode to repeat this subset. The fixtures use synthetic
markers. This does not qualify private presets, embedded scripts or live provider behavior.

## Passing a saved chat back to Node

The [initial attempt](https://github.com/cocokoishi/GoTavern/actions/runs/51055778435)
stopped before the first save. The workflow created a fresh user profile for
isolated generation before the [writer](../../tests/browser/q21-data-handback.mjs)
checked that the data root was empty. The writer now checks the directory first,
then stages the profile alongside the public card and tokenizer files. Later
phases use the state on disk, including the saved settings.

[Two independent runs](https://github.com/cocokoishi/GoTavern/actions/runs/51060422561)
on `fd75112a` reached both directions of the [hand-back check](../../tests/oracle/q21/judge-handback.mjs).
Each iteration recorded six writer steps and seventeen subsequent steps.
Stock opened the exact chat Go had saved, added a turn, continued once and
created a branch. Go reopened the resulting tree, compared the roster,
card metadata and chat associations, and wrote another turn. Stock then
found all three markers in the saved conversation. This is one public
card on a fresh installation. A long-used private profile remains untested.

## Counting the same request

In [the first boundary drive](https://github.com/cocokoishi/GoTavern/actions/runs/51055778435),
the browser kept 12 history messages at a context of 4,260 and 11 at 4,259.
Each server sent the same 14,581-byte request above the boundary and the same
13,138-byte request below it. The six Author's Note cases and 31 truncation
checks passed. That run later stopped at the separate empty-root check
[described above](#passing-a-saved-chat-back-to-node).

The old count comparison grouped requests by their URL and the first 120
characters of the first message. That left only 43 shared keys at each limit.
The [stock tokenizer](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/endpoints/tokenizers.js#L998-L1028)
counts the other fields too. In the recorded traffic, including a user name
changed one count from 243 to 246 even though the text stayed the same.

Rechecking the original reports by method, full target and raw POST body
gave the following result. Repeated calls enter the last column once for
each distinct request whose frequency differed.

| Context | Shared requests | Different answers | Node only | Go only | Different frequency |
|---:|---:|---:|---:|---:|---:|
| 4,260 | 67 | 0 | 1 | 0 | 8 |
| 4,259 | 67 | 0 | 0 | 0 | 7 |

The [comparator](../../tests/browser/compare-preset-legs.mjs) now uses the byte
length and SHA-256 of the full submitted body. It reports frequency and
one-sided requests separately. `tokenizerCountsAgree` still requires all
calls to agree. `pairedTokenCountsAgree` checks the answers to shared requests,
including repeated calls. Missing responses and an empty intersection cannot
pass. The [controls](../../tests/browser/tokenizer-comparator-selftest.mjs)
[failed on the previous comparison](https://github.com/cocokoishi/GoTavern/actions/runs/51061436575)
and [passed with the full identity](https://github.com/cocokoishi/GoTavern/actions/runs/51062350056).

## Displaying a card and changing the background

[The earlier asset test](https://github.com/cocokoishi/GoTavern/actions/runs/51054145358)
could finish before first-run setup. The gallery click had no handler, a
direct call could change the persona and the page still showed the transparent
default. The revised [startup driver](../../tests/browser/stock-ui.mjs) waits
for `APP_READY`. The [card driver](../../tests/browser/asset-page.mjs) checks
the selected avatar, waits for `CHAT_LOADED` and declines the stock prompts for
the embedded regex and lorebook. It waits for the gallery transition to finish
before decoding the image named by the computed style.

[Run 51062370011](https://github.com/cocokoishi/GoTavern/actions/runs/51062370011)
at `559aeb05` passed 35 display checks.
Both browsers loaded the same 147 distinct URLs with no failures. Each decoded
three roster avatars and one message avatar, switched persona by clicking a
non-current row and selected the 2 × 2 test background from 24 gallery tiles.
All 29 thumbnail responses differed in encoded bytes. The status and content
type matched. All other image bytes matched.

Across four viewport sizes, the browsers agreed on reachability in all
40 observations. In 17 of these, neither browser could reach the control
or image. These observations do not prove usability. This test covers one
unlocked system background. Locked and per-chat backgrounds, pagination and
pixel-level rendering remain outside the claim.

### Decoding the thumbnail responses

[Run 51110945593](https://github.com/cocokoishi/GoTavern/actions/runs/51110945593)
added a [browser measurement](../../tests/browser/asset-comparison.json) for each
thumbnail, including the CSS backgrounds. Chromium decoded the bytes captured by
Playwright without a second fetch. Its byte count and SHA-256 matched the recorded
HTTP response in each of the 58 observations. Every earlier request, digest and
DOM observation stayed the same.

| Image on the page | Pairs | Width × height on each server |
|---|---:|---|
| Character avatar | 3 | 96 × 144 |
| Persona | 2 | 96 × 144 |
| Background | 16 | 160 × 90 |
| Background | 6 | 159 × 90 |
| Background | 2 | 120 × 120 |

[Stock SillyTavern](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/src/endpoints/thumbnails.js#L206-L236)
crops avatars and personas to fixed dimensions. It resizes backgrounds using
the source aspect ratio and the target pixel area. The checks compare dimensions
with the stock response for each file. They cover the [default settings](../../upstream/default/config.yaml#L232-L243).

Two earlier checks missed real gaps. The [stored-report verifier](https://github.com/cocokoishi/GoTavern/actions/runs/51110945553/job/157830813150)
accepted a different digest and two missing requests. The [live comparison](https://github.com/cocokoishi/GoTavern/actions/runs/51111857672/job/157834015491)
also accepted a changed height and an absent decoder result. The [revised check](../../tools/browser-evidence/thumbnail-display.mjs)
uses the roster, persona rows and gallery as its inventory. The [Linux controls](https://github.com/cocokoishi/GoTavern/actions/runs/51112710055/job/157837021765)
rejected the altered evidence. The [repeat capture](https://github.com/cocokoishi/GoTavern/actions/runs/51112707323)
reproduced every dimension and response digest.

## Checking extensions offline

A stock profile can ask the server to contact Horde while the page loads.
In the [stopped trial](https://github.com/cocokoishi/GoTavern/actions/runs/51057420969),
both browsers received HTTP 200 on `/api/horde/status` and `/api/horde/text-models`.
One extension also tried to reach GitHub. That trial cannot establish an
offline result.

The [dependency step](../../tests/browser/prepare-locked-extensions.mjs) checks
the requested revisions first. Browsers then run on fresh profiles set to
Chat Completion. The [Linux network namespace](../../scripts/run-loopback-only.sh)
has only a loopback interface. It contains the browser, local peer, server
and child processes. Each extension's Git origin points at a local mirror.
A missing prepared checkout stops the run.

- [Two Linux lifecycle cases](https://github.com/cocokoishi/GoTavern/actions/runs/51065321554)
  covered RPG Companion and Horae. The eight reports recorded 24 browser contexts
  including uninstall, with zero attempts to start Horde.
- The [Linux corpus job](https://github.com/cocokoishi/GoTavern/actions/runs/51065740694/job/157677115969)
  compared the 20 extensions together and six pairs. All seven comparisons
  passed their 22 checks. The 28 reports contain 13,651 browser request records
  and no Horde request. This is a job-level observation. The diagnostic workflow
  also included desktop jobs that failed before the browser launched.
- In the [overhead job](https://github.com/cocokoishi/GoTavern/actions/runs/51065740694/job/157677115417),
  the clean and extended profiles opened on both servers. Each extended profile
  made 437 extension asset requests. Both reported 404 for the SimTracker
  default prompt and the Copilot session file. Both recorded a blocked GitHub
  request. No external response is used as a reference.

### Checking the first completion

A model lookup can reach the recording peer before the first completion.
In [the original replay](https://github.com/cocokoishi/GoTavern/actions/runs/51176795120/job/158060605403)
the runner reproduced all 34 comparison files and decisions, then accepted
one extra space at the end of the first completion. The initial `GET /models`
still matched. Parsing the two bodies also produced equivalent JSON. This
was enough for a rule intended only for a later request from an extension.

The [request check](../../tests/browser/extension-generation.mjs) now finds
the first `POST /chat/completions` on each leg. For every request it checks
method, raw target, length and SHA-256 against the capture. It recomputes
both length and SHA-256 from the stored UTF-8 body. The lookup sequence
and first completion bytes must agree. The cancellation comparison also
requires a Stop click, a `GENERATION_STOPPED` event and a disconnect after
the peer wrote frames. These extension captures do not record request headers.
Separate [provider tests](../surface-coverage.md) check the headers they record.

[The corrected replay](https://github.com/cocokoishi/GoTavern/actions/runs/51177349691/job/158062558240)
rejected ten changes and accepted both restored inputs. It then failed on
coverage. Guinevere UI, Prome VN and Custom Scenario had lifecycle reports
that called for generation, but the earlier runner skipped them. It omitted
the `chat-events` and `world-info` categories. The driver and lifecycle report
now use [the same capability list](../../tests/browser/third-party-extensions.mjs).
The [release manifest](../release-manifest.json) requires a measured first
completion in both modes for all 20 locked extensions, including 20 cancellations.

The [aggregate job](../../.github/workflows/third-party-extension-compat.yml)
downloads all four shards. It [replays the raw pairs](../../tests/browser/replay-extension-generation.mjs)
and checks the full comparison and each decision against the original reports.
See `generation.json` inside `extension-compat-evidence` for the first request
digest, whether the complete request lists matched, and any window limit.
A matching first completion cannot establish that a later request finished.

The [Linux replay step](https://github.com/cocokoishi/GoTavern/actions/runs/51177723528/job/158079088247)
then verified 40 pairs including 20 cancellations. Both peers recorded 64
requests totaling 351,867 body bytes each. The complete lists matched on
that run. The diagnostic workflow failed later because GitHub could not
allocate an Apple silicon runner. Only the Linux replay is described here.
The [summary checks](https://github.com/cocokoishi/GoTavern/actions/runs/51179301252/job/158079443158)
also verified that a failed stock run or a missing cancellation reduces
the eligible count to 19 and produces a JUnit failure. Restoring the
original summaries restored all 20 rows.

### Follow-up generations

In an [earlier Linux shard](https://github.com/cocokoishi/GoTavern/actions/runs/51170744952/job/158040660684),
`st-stepped-thinking` started two generations per server in the cancellation
case. The first 7,918-byte POST matched and both clients disconnected.
Stock sent another 7,400-byte POST before the 60-second observation ended
with one request still in flight. The Go run had returned to idle. The
full lists differed. For the non-streaming case both peers saw three
matching POSTs. Both browsers reported `Internal Server Error` even though
the three generation responses on each side had HTTP status 200.

Treat the follow-up after Stop as **partial**. If you use stepped generation,
check for a new turn after stopping, and check the chat before retrying.
Doom’s tracker can also start a separate completion. A different tracker
body is reported as a difference in the full list. Neither exception can
accept a change to the first POST.

### Counting extension traffic

The [earlier extension soak](https://github.com/cocokoishi/GoTavern/actions/runs/51092270365/job/157782632000)
added cumulative snapshots. That counted the first response once for every later
iteration. It also omitted the counters on seven retried iterations per server
before restart. The raw rows give the following correction to that run.

| Phase | Go reported | Go observed | Stock reported | Stock observed |
|---|---:|---:|---:|---:|
| Before restart | 117,093 | 2,956 | 91,246 | 2,509 |
| After restart | 7,255 | 675 | 4,629 | 523 |

The [recorder](../../tests/browser/extension-corpus-probe.mjs) now counts each
same-origin `/api/` response once when its headers arrive. Requests without
response headers stay in the raw rows. Iteration zero covers setup and final
reads. Each retry stays in the interval of its first attempt. The
[comparison](../../tests/browser/compare-extension-corpus.mjs) recomputes response
counts, error rates and latency distributions from the rows. The
[old check](https://github.com/cocokoishi/GoTavern/actions/runs/51113983537/job/157841504363)
accepted eight corrupted pairs. The
[revised check](https://github.com/cocokoishi/GoTavern/actions/runs/51114463229/job/157843213323)
rejected all eight and accepted the original two-phase pair.

The [extension workflow](../../.github/workflows/third-party-extension-compat.yml)
offers two focused checks. Select `corpus` for a single turn before and after
restart with all 20 extensions and with six pairs. Select `soak-preview` for
one minute per phase on each server. That job and its artifact use separate
names. Only the full workflow runs the required 30-minute session and the
two-minute restart check on each server.

### Stopping a turn from the page

The [first preview](https://github.com/cocokoishi/GoTavern/actions/runs/51114979974)
matched 617 Go and 622 stock API responses to their respective raw rows. It also
found that four of five Stop clicks on each server happened before generation
started. The [button](../../upstream/public/index.html#L8117) is present even while hidden.
Stock [marks the page busy](../../upstream/public/script.js#L4399-L4404) before
it [shows the button](../../upstream/public/script.js#L4428-L4432).

The driver now waits for the visible control and an active generation before
clicking. It observes [`GENERATION_STOPPED`](../../upstream/public/script.js#L5607-L5619)
and the return to idle. The [previous comparison](https://github.com/cocokoishi/GoTavern/actions/runs/51119092454/job/157859612808)
accepted hidden clicks, an idle page at click time, a missing event, a busy page
after the click and a missing attempt. The [new controls](https://github.com/cocokoishi/GoTavern/actions/runs/51119473487/job/157860968829)
rejected all five. These observations cover the browser action. The separate
[streaming checks](../../tests/browser/compare-streaming-legs.mjs) measure cancellation at the provider.

### Reopening the same conversation

In the [diagnostic run](https://github.com/cocokoishi/GoTavern/actions/runs/51122638752)
both browsers showed replies while three dialogs still covered the chat.
Recovery then opened the default Assistant. A nonempty conversation on each
server could therefore satisfy the old restart check even if the messages
from before the restart had disappeared.

The first visit now closes the [CharMemory wizard](https://github.com/bal-spec/sillytavern-character-memory/blob/35fcf22bf0a5b4273fd19e06a2ff82d0ed520ab3/index.js#L10211-L10214)
and the [ST-Copilot changelog](https://github.com/Supker/ST-Copilot/blob/14809604817b632810903afcf44d0db07608fb12/index.js#L15698-L15733)
when those extensions are present. The changelog blocked clicks on the
character list in [both browsers](https://github.com/cocokoishi/GoTavern/actions/runs/51125127655).
[A second run](https://github.com/cocokoishi/GoTavern/actions/runs/51126601197)
exposed another layer. [RPG Companion](https://github.com/SpicyMarinara/rpg-companion-sillytavern/blob/9c4800957e694e4f3b81dd3427f97ff1a3b75934/src/systems/ui/modals.js#L599-L731)
tracks notices in browser storage. [Doom’s Enhancement Suite](https://github.com/DangerDaza/Dooms-Enhancement-Suite/blob/893b1e17f00f63f08de913777063b61e8d424882/src/systems/ui/whatsNew.js#L36-L49)
saves its version in the user settings. The two extensions can appear in
[either order](https://github.com/cocokoishi/GoTavern/actions/runs/51129176401/job/157900845914).
The driver checks which close button would receive a click, clicks that
button and waits for the layer to disappear before checking again.

The driver opens the card and declines its [regex and lorebook prompts](../../tests/browser/asset-page.mjs).
After a restart or reload the browser uses the stock
[character](../../upstream/public/script.js#L875-L911) and
[history](../../upstream/public/script.js#L7744-L7753) actions.
Each installation has its own timestamped chat ID. The browser must find its
own saved user message under the original avatar and ID before sending again.
The restart comparison checks the saved length before the next turn and
requires the conversation to grow.

[The old comparator](https://github.com/cocokoishi/GoTavern/actions/runs/51123526565/job/157877287132)
accepted 12 changes including a different character, a new chat, a missing
saved message and a send with no completion. The
[updated self-test](https://github.com/cocokoishi/GoTavern/actions/runs/51124655669/job/157879102437)
rejected all 12 and accepted the unchanged pair.

### Matching a reply to the local provider

[Narrative Agent](https://github.com/Lol1p0p/narrative-agent/blob/29a86d7323eb409131fdb28d926e3ea451eccb5c/bridge.js#L63-L121)
replaces the message list with a relay request. For the locked set of 20
extensions the browser keeps that feature enabled. The request must contain
both relay strings. For pairs without Narrative Agent the request must contain
the new user marker. In both cases the marker must appear in the open chat,
and the assistant message must match a unique, completed response to a
`POST /v1/chat/completions` received during that send. The peer uses a new
reply number for every completion.

The [short run](https://github.com/cocokoishi/GoTavern/actions/runs/51127921867/job/157891006163)
matched all 24 sends to replies and recovered the saved turn six times.
All eight stops recorded a visible control, active generation, a stop event
and a return to idle. The Go and stock profiles recorded 585 and 569 API
responses respectively. None had status 400 or higher. Both logged extension
errors, including unavailable Tavern Helper functions, missing tracker data
and a missing OpenRouter key for CharMemory. Both recorded aborted requests.
The 20-extension profile runs without the extra two extensions in the
combined session.

A [separate load test](https://github.com/cocokoishi/GoTavern/actions/runs/51131935407/job/157905129189)
recorded 13,982 browser requests. In 24 sends across six pairs, the provider
received the user marker. In four sends with all extensions installed it
received the relay instead. Both servers reopened the saved turn on all
seven profiles, giving 14 verified restarts.

The local peer returns synthetic replies. They expose which request supplied the
visible answer. They do not exercise Narrative Agent’s subsequent writing pipeline,
which requires the model to echo a specific placeholder. The combined session
below tests normal prompt delivery after turning off the relay in settings.

### Why the relay request can change size

Stock [runs prompt handlers in order](../../upstream/public/lib/eventemitter.js#L135-L149).
[Horae](https://github.com/SenriYuki/SillyTavern-Horae/blob/7a8859897bbfc6f0781ac5eb2451bc607e2bab95/index.js#L21465-L21524)
waits for localization, prompts and the drawer before registering.
[Narrative Agent](https://github.com/Lol1p0p/narrative-agent/blob/29a86d7323eb409131fdb28d926e3ea451eccb5c/index.js#L16-L36)
also loads asynchronously. If Horae runs first, the relay replaces its
addition. In the opposite order, Horae adds a system message after the relay.

The [unmodified page](https://github.com/cocokoishi/GoTavern/actions/runs/51130823469/job/157904220065)
showed both orders within the Go drive. The stock drive in that run showed
only Horae first. The sizes below are the exact request body lengths at
the peer. Both profiles shared the same digests for the two smaller bodies.

| First handler | Go sends | Stock sends | Streaming bytes | JSON bytes | Roles seen by the provider |
|---|---:|---:|---:|---:|---|
| Horae | 5 | 14 | 329 | 330 | system, user |
| Narrative Agent | 10 | 0 | 12,223 | 12,224 | system, user, system |

In a [second observation with no imposed delay](https://github.com/cocokoishi/GoTavern/actions/runs/51135713475/job/157918294327),
the sixth send on stock before restart also ran the relay first. Its 12,223-byte
request matched the six Go requests in that order. The seven shorter streaming
requests on stock matched the two on Go. Each comparison includes the method,
target, eight headers, length and SHA-256. The two servers had no shared order
for the non-streaming requests in this run.

The 20-extension profile at default settings has a **timing-dependent prompt difference**.
A successful restart test establishes which saved chat got the answer.
It cannot establish that all extension combinations send identical prompts.

The [separate order check](https://github.com/cocokoishi/GoTavern/actions/runs/51134119747/job/157914214320)
uses new profiles and delays only Horae’s request for
`prompts/en/customSystemPrompt.txt` until Narrative Agent registers. The
browser then releases the request to the actual server. In the four captures
the file matched the locked extension’s 11,559 bytes and SHA-256. Go and
stock both delivered the longer request before and after a restart. All four
bodies had SHA-256 `22d4fc220bcccd6a99ac222dd084fde0e4bd3516be4744534833d204bd057016`.
All eight headers agreed under the [peer comparison](../../tests/browser/peer-fields.mjs),
which verifies the temporary loopback authority and hashes the synthetic
authorization value. This test reproduces the order on stock. It does not
measure how often either order occurs.

The [repeat with identical inputs](https://github.com/cocokoishi/GoTavern/actions/runs/51135705354/job/157924704325)
reproduced that digest on both sides of the restart. The
[verifier](../../tests/browser/extension-relay-order.mjs) rejected 14 changes
in each phase, including a changed header, swapped handler order and wrong
reply number. It accepted the original captures after each set of changes.

### Combined session with 22 extensions

[The full profile](https://github.com/cocokoishi/GoTavern/actions/runs/51066140847)
combined the 20 locked extensions with Tavern Helper and LittleWhiteBox.
Each subject completed 94 initial steps and 24 after restart. Stock then
completed another 17 steps on the tree Go had saved. The comparison matched
on 261 checks with ten provider requests in each initial drive, one on
each restart and one at hand-back.

There was a shared browser error. In that run and the
[earlier full profile](https://github.com/cocokoishi/GoTavern/actions/runs/51001206155),
both subjects recorded four copies of `Cannot access 'onScroll' before initialization`
in `recast-post-processing`. At the [locked revision](../../tests/browser/third-party-extensions.lock.json)
`a7ac25a24787`, `index.js` lines 140–164 can schedule `releaseScrollPin` and return
before the local `onScroll` binding is initialized. The error can affect scroll
position. None of the restart or hand-back reports in the later run recorded
this error. The counts describe those sessions, with no change to the extension.

The [comparison](../../tests/browser/compare-combination-journey.mjs) pairs
each error from the initial Go drive with one stock occurrence. Only the local
browser origin is normalized. In [the negative test](https://github.com/cocokoishi/GoTavern/actions/runs/51070428305),
the prior comparison accepted five identical Go errors against four stock
errors, four against three and a missing Go error list. That run failed.
With the corrected comparison, [GoTavern Lane CI 51071364749](https://github.com/cocokoishi/GoTavern/actions/runs/51071364749/job/157692500785)
passed all 48 controls in the fixture and asset guard step. All three cases
now fail `page-errors-are-not-gotavern-specific`. Restoring four errors on
each side passes the same check.

### Helper state after restart

The [first isolated check](https://github.com/cocokoishi/GoTavern/actions/runs/51066133539)
logged a pass but uploaded no report from its hidden directory.
[The repeat](https://github.com/cocokoishi/GoTavern/actions/runs/51068011527)
archived all four raw reports, the comparison and two logs. Each subject
completed 23 steps and another nine after restart. All 30 checks passed.
The five negative controls cover missing disk state, dropped prompt injection,
event order, a missing preset change and differing request bytes.
