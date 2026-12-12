# Account ZIP handoff (scoped Linux check)

This checks a downloaded **user directory**, not recovery of a lost account
database. There is no upload or server-side restore operation. The script
keeps the existing account layout and restores into an absent user directory
while both servers are stopped. It never launches against an existing data root.

Run from a clean GoTavern checkout with a clean, pinned stock checkout and
physical Node dependencies installed there using `npm ci`. Use an unpacked
native Linux build with clean Go VCS metadata matching that GoTavern checkout.
The output directory must be new and outside both repositories and the package.

```sh
python3 tools/scoped/check-account-backup-handoff.py \
  "$STOCK" "$PACKAGE" "$(git rev-parse HEAD)" "$NEW_OUTPUT"
```

The check builds a disposable stock installation from the pinned Git archive,
copies its dependencies and adds just the Go executable. It uses loopback,
explicit config and data paths, and fresh logins. Extensions and downloads are
disabled; extension files are data here, not proof of plugin execution.

1. Stock creates two non-admin users. Seed both with the same paths but
   distinct settings, chats, groups, worldbooks, presets, media and notes.
2. Download A's ZIP from stock in chunks. Check CRCs, exact membership,
   file sizes and SHA-256, empty directories and excluded private sentinels.
   Copy the rest of the tree **without** A. Restore A from the ZIP only.
3. Go reads both accounts, continues A's conversation, and exports B.
   Repeat the offline restore for B. Compare the entire sibling directory
   and existing account store before and after each offline restore.
4. Stock reads both, continues B's conversation, and stops. Go reopens
   both histories. Compare seeded files before and after each transition.

The output contains the original ZIPs, member manifests and `receipt.json`.
Keep these outside version control. ZIP digests identify particular downloads,
not reproducible build targets. The verifier rejects incomplete downloads,
a truncated copy, a one-bit change and the sibling's settings digest locally;
it does **not** send damaged data to either server.

## Local observation, not a release gate

On Linux x86-64 with Node 24.19.0, stock 1.19.1
(`82b64a45c34facbc98ff4b9f33c067d3ccab6a17`) and the Go binary from
`GoTavern@578c10de7e40` (binary SHA-256
`947459e7aeb46bac03a807ea7dba2bf3e3ec2f4c5636223328c9fc76acca8ae9`),
this check observed five clean
process exits, 75 successful POSTs, 12 account views and two offline restores.
Each ZIP matched 210 files and 36 directories. Both histories contained the
two original JSONL records and the correct continuation after the final restart.
All four local negative controls failed as expected on each download.

This is a synthetic fixture with existing identities and one populated
layout. It does not qualify a published package, a zero-argument launch,
a concurrent backup during writes, or all possible archives.
