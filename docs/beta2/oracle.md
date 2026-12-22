# Comparing the two SillyTavern pins

The active reference is [SillyTavern 1.19.1](https://github.com/SillyTavern/SillyTavern/tree/82b64a45c34facbc98ff4b9f33c067d3ccab6a17).
The [1.19.0 reference](https://github.com/SillyTavern/SillyTavern/tree/06bde939fb1e9c4c8d8641d810f0a916b5bce127) remains available to reproduce older results.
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
