# Project progress

Task 002 is complete on `develop` following the documentation baseline at `3b26a4c`. The CLI version is `0.3.0`. The integrated `master` baseline is `f82e2cb`. The first production-vault import and real four-device synchronization check are pending.

## Current implementation

| Area | Implemented | Pending |
| --- | --- | --- |
| Archive and configuration | Status, import and read-only verify. Each UUID's metadata records the original path and SHA-256. Verification follows the stored layout after threshold changes. Format and codec choices are fixed in code. | Raspberry Pi integration verification at Task 7. |
| Exclusions and coordination | Shared `madobsidian_exclusions.ini` uses hashed path keys and JSON records. A blocking OS vault lock and a nested exclusions lock serialize local work. | Readable JSON path-to-reason map, atomic replacement and a single lock that reports contention and skips the invocation. |
| Import and recovery | Same-filesystem staging, no-overwrite publication, targeted note edits, rollback and per-file reporting. A seven-phase journal travels inside the object. Normal import hashes the source during planning, hashes it again before the move and rechecks staged bytes. | Recover by directory location and journal presence, hash the original once on success and settle journal placement across publication. |
| Markdown and sync | Active wiki and inline Markdown links are supported. The planner traverses vault Markdown for each candidate and skips conflict copies. It does not prune `.obsidian` or `.stversions`. A vault-wide preflight blocks conflicts by default and unfinished transfers outside Incoming even with the opt-in conflict setting. | Include conflict notes, prune internal and backup trees, share candidate rules and skip only affected media or operations. |
| Media | Oriented WebP images and full-length H.264/AAC MP4 previews with configurable watermarks. Video generation scans source and output timelines. The VFR watermark also uses source frame count and timing. | Keep encoder and watermark behavior while reducing normal runtime checks. Preserve timeline comparisons in meaningful tests. |
| Deployment and retrieval | The CLI produces stable original links. A previous test used isolated Syncthing peers on loopback. | Verify real ignore rules and the Windows–Pi archive path. Pi scheduling and backup setup, Android prototype, plugin, retrieval services and device-local caches are pending. |

## Verification and open issues

- **Task 002 on Windows.** Focused archive, configuration and CLI tests passed (53). Importer, vault, locking, platform and transaction tests passed (63 passed, one POSIX-only skip). The preview, media eligibility and watermark tests passed (27), including real WebP and FFmpeg/FFprobe runs for video duration, VFR and delayed audio. The threshold regression imports into both storage classes and verifies them after changing the setting. No Pi or Syncthing loopback run was performed for this task.
- **Previous full Windows run at `8bee1ef`.** The recorded full run of `python -m unittest discover -s tests -v` discovered 178 tests. 177 passed, one POSIX-only filename test was skipped, and there were zero failures or errors. This run included the loopback test.
- **Nondeterministic recovery assertion.** A prior focused run failed in `test_unfiltered_recovery_still_rejects_unrelated_malformed_journal`. Recovery visits stages in sorted order. The test expects the valid stage to be restored before the malformed one is encountered, but the valid stage has a random name. A later pass leaves the issue open. Establish the intended per-operation behavior and test it deterministically during recovery work.
- **Raspberry Pi.** An earlier Debian 12 / FFmpeg 5.1.9 run reported nine errors and one failure in 171 tests. The subsequent fixture and timing fixes passed 12 focused video tests on Windows with FFmpeg 5.1.2. The corrected code, including `8bee1ef`, still needs a Pi run.
- **Infrastructure.** No production-vault import or four-device verification has been recorded. Confirm that large originals can reach both permanent archive devices while the VPS excludes them. Journal locality, exact retrieval routes, authentication, Android file access and per-device cache sizes remain open.

The [implementation plan](IMPLEMENTATION_PLAN.md) assigns the remaining work.
