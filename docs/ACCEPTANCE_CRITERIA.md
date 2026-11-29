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

- On the real devices, an Android attachment in Incoming reaches the importer. Notes, metadata, previews, small originals and exclusions converge on all four. Large archived originals converge on Windows and Pi. Staging, caches, cache inventories, logs, locks and machine settings stay local.
- Once retrieval exists, an authenticated UUID request can read a permanent original. Path-based reads and client modifications are unavailable. A proxy cache hit serves locally. The plugin opens permanent or cached copies and offers download, progress, failure reporting and retry for a missing original. It detects a checksum mismatch before exposing a download as complete.
- Exercise expiration while below capacity and least-recently-accessed eviction above capacity. Pinned objects count toward occupancy and survive eviction, including when pins alone exceed the limit. Active files and permanent originals survive cleanup. Local inventory and cached files can be reconciled.

Use focused behavior tests during development and full suites at integration milestones. Representative recovery cases and actual device synchronization provide the required evidence. Investigate nondeterministic failures and record platform gaps.
