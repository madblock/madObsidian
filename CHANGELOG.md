# Changelog

## 0.5.0

- Retrieve missing originals over authenticated HTTPS with byte-count progress, cancellation, size-checked cache publication and automatic external opening on Windows and Android.
- Persist downloaded originals in a device-local LRU cache with a configurable 5 GB default, oversized-file handling, individual removal and Clear cache.
- Keep OS-encrypted WebDAV credentials and cache capacity on each device. Only the server URL and username synchronize.

## 0.4.0 — 2026-12-10

- Released the Windows plugin and CLI together. New large-media imports, dry-run plans and recovery use `[original](obsidian://madobsidian?id=UUID)`.
- The user qualified Windows local-original detection and the Open original / Download original labels. Each link shows one external-link icon. Opening an available original gives one short notice and launches the associated application once per activation.
- Android download and cache verification are experimental palette commands. Production retrieval and physical Android qualification remain pending.

- Video imports validate the encoded streams with FFprobe. Frame-level timing checks run in development tests, and source video timestamps still determine the VFR watermark. Archive verification inspects stored MP4 streams without decoding the entire preview.

- Markdown conflict copies now participate in imports. Removed the allow_unrelated_syncthing_conflicts option and the vault-wide synchronization preflight. Conflicted or transferring Incoming media can retry automatically.

- Import hashes each staged original once. Recovery restores unpublished originals for retry and finishes published note updates using the recorded layout, including after import preferences change.

- Replaced hashed INI exclusions with a shared UTF-8 JSON map of Incoming-relative paths to failure reasons. Edit the file between runs to retry a file.
- Import, recovery and verification now try one local vault lock. A busy scheduled import reports a skip and exits successfully. Removed the separate exclusions lock and automatic lock waits.

- Removed the archive index and its rebuild command. Verification now checks each UUID object's recorded original path and preview independently of the current import threshold. Status omits index diagnostics.
- Removed the fixed image format, video container and codec settings from the INI. Previews continue to use WebP and H.264/AAC MP4.

- Updated the engineering documentation for one trusted user and one vault across four devices. Approved a simpler archive, recovery and synchronization model and future authenticated original retrieval. This checkpoint changes documentation only.

## 0.3.0 development — 2026-11-25 to 2026-11-26

- Unified imports around the Obsidian attachment folder. Added nested Incoming paths, portable storage names, active Markdown reference handling, shared path exclusions and read-only vault diagnostics.
- Strengthened journaled publication, note completion and rollback. Coordinated archive verification and index replacement with imports and exercised recovery across two isolated Syncthing peers.
- Fixed FFmpeg 5.1 preview timestamp handling and delayed AAC timing. Updated executable-permission and rotation fixtures for cross-platform testing.
- Added an opt-in setting for imports with unrelated Syncthing conflicts, retaining the existing checks for managed data and unfinished transfers.

## 0.2.2 — 2026-11-25

- Added independent FFmpeg and FFprobe executable overrides, separated pending recoveries from dry-run import counts and skipped font validation when watermarking is disabled.
- Added engineering documentation and regression coverage for safe exclusion after an initial read failure.

## 0.2.1 — 2026-11-23

- Added persistent INI exclusions, per-vault OS locking and separate reporting of ignored media. Protected exclusion updates with a local lock.

## 0.2.0 — 2026-11-22

- Introduced move-only vault import, small and large original storage, dry-run note diffs and stable original links. Limited imports to referenced media.
- Added transaction recovery, atomic note updates, per-file failure reporting and local logging. Introduced INI configuration and verification for the vault layout.

## 0.1.0 — 2026-11-15 to 2026-11-16

- Introduced the Python CLI and copy-based importer with UUID objects, SHA-256 metadata, archive verification and index rebuilding.
- Added oriented WebP image previews, bundled watermark typography and full-length H.264/AAC video previews with timing checks.
