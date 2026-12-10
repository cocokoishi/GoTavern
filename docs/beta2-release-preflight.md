# Beta 2 release preflight

The ordinary validation branch checks the active 1.19.1 runtime and a
[scoped evidence ledger](compatibility-matrix-1.19.1.md). It does not authorize
a release.

The Beta 2 build requires its own matrix-produced Linux, Windows and macOS
ARM64 archives to boot on native runners. Publication checks the receipts
against the actual commit and archive bytes. The archive results, the
14 required same-commit workflows, and the protected digest of an independently
verified mixed-workload report are separate requirements. For this policy the
protected value is `beta2-mixed-work-v2:COMMIT:LINUX_AMD64_BINARY_SHA256:RAW_REPORT_SHA256`.
A maintainer independently validates the actual schema-5 report and its bytes
before recording the value; the tag checks this binding, not the raw report.
Legacy triples and smoke reports do not qualify.

Do not tag an ordinary preview. A short diagnostic, a run on a different
commit, or a partial report cannot satisfy the continuous test. Complete any
candidate changes before binding the report to the final Linux amd64 build.
