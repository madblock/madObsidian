# Acceptance criteria

These are outcomes for the approved design. Apply each to the task that delivers it. [Progress](PROGRESS.md) records what has actually been verified.

## Import and recovery

- A referenced small attachment moves intact into `shared/`. At the exact size threshold and above, the original goes into `originals/` and its required preview is available before publication. Metadata resolves the UUID directly and its SHA-256 matches the original. Normal successful import calculates that checksum once.
- Dry-run selects the same eligible files as import, shows planned note changes and reports pending recovery without changing vault contents. Hidden, unreferenced, ambiguous, excluded, incomplete or conflicted media are left in place.
- A reference found only in a conflict note can trigger import. If ordinary and conflict notes both reference the file, both get the correct target. Backup trees, application internals, inactive references and unrelated note content are preserved. Unrelated conflicts and transfers allow import to proceed.
- Interrupt one import before publication and another after publication. The former restores the original when safe. The latter finishes pending note updates once, even on another recovery attempt. An occupied restore path or ambiguous note edit preserves available originals and the journal and identifies the problem.
- Fail a required preview for one file in a batch. Its original is retained or restored in Incoming, its links remain intact, the failure is reported and another eligible file can complete. A failed batch returns a nonzero status. A UTF-8 JSON entry records the readable relative path and reason. Removing the entry permits retry.
- A second local import immediately reports a skip and returns success without changing the vault. Other lock errors fail the invocation. A subsequent import can acquire the lock after the owner exits. Updates to exclusions use the same lock and atomic replacement.

## Media and verification

- Image previews respect orientation, dimension limits and transparency. Video previews preserve full duration, orientation, variable timing and A/V synchronization, including delayed audio and silent sources. Exercise representative real encodes on Windows and Pi.
- A successful encode, nonempty output and lightweight stream checks suffice for normal video import. On a permanent archive host, read-only verification detects a changed or missing original and a missing required preview using the UUID directory and its required `original_path`. Changes to import and preview settings preserve existing object validity and leave stored preview bytes untouched. Report verification problems without changing archive contents.

## Deployment and future retrieval

- On the real devices, an Android attachment in Incoming reaches the importer. Notes, metadata, previews, small originals and exclusions converge on all four. Large archived originals converge on Windows and Pi. Staging, caches, indexes, logs, locks and machine configuration stay local. WebDAV URL and username synchronize. Each device retains its own cache limit across restart. Each device requires its own password entry and recovers its encrypted login after a complete app restart.
- A private WebDAV client can read notes, Incoming and archived objects. The shared-library credentials cannot access them. WebDAV excludes operational directories and rejects writes. One link activation opens the permanent original, then a completed cache hit, or downloads the recorded path. Verify actual progress, cancellation, byte counts and automatic opening on devices.
- Exercise least-recently-used eviction on publication, one oversized original, individual removal, confirmed clear and restart with a damaged index. Active files and permanent originals survive cleanup.

Use focused behavior tests during development and full suites at integration milestones. Representative recovery cases and actual device synchronization provide the required evidence. Investigate nondeterministic failures and record platform gaps.
