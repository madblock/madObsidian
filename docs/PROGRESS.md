# Project progress

Task 006 is complete on `develop`. The CLI version is `0.3.0`. The integrated `master` baseline is `f82e2cb`. The first production-vault import and real four-device synchronization check are pending.

## Current implementation

| Area | Implemented | Pending |
| --- | --- | --- |
| Archive and configuration | Status, import and read-only verify. Each UUID's metadata records the original path and SHA-256. Verification follows the stored layout after threshold changes. Format and codec choices are fixed in code. | Raspberry Pi integration verification at Task 7. |
| Exclusions and coordination | Shared `madobsidian_exclusions.json` maps exact Incoming-relative paths to failure reasons. Import, recovery and verify use one non-blocking local OS lock. Busy imports report a successful skip. | Raspberry Pi lock verification at Task 7. |
| Import and recovery | Staged originals are hashed once. The journal travels with the object through publication. Recovery restores unpublished originals or finishes pending note edits using the recorded layout. | Real-device recovery after synchronization at Task 8. |
| Markdown and sync | Active references are indexed once during discovery. Conflict notes participate. Incoming artifacts defer affected media without permanent exclusions. Recovery checks the transaction inputs. | Four-device synchronization qualification at Task 8. |
| Media | Oriented WebP and full-length H.264/AAC previews. Video imports use lightweight output stream inspection and one source timestamp scan when watermarking is enabled. Explicit verification hashes permanent originals and checks stored preview readability. | Debian 12 and FFmpeg 5.1.9 qualification at Task 7. |
| Deployment and retrieval | The CLI produces stable original links. A previous test used isolated Syncthing peers on loopback. | Verify real ignore rules and the Windows–Pi archive path. Pi scheduling and backup setup, Android prototype, plugin, retrieval services and device-local caches are pending. |

## Verification and open issues

- **Task 006 verification on Windows.** Python 3.11.6 with FFmpeg/FFprobe build N-128915-g3d16b774d7 ran 158 focused tests. 157 passed and the POSIX-only filename case was skipped. Real clips exercised rotation, CFR, VFR average-FPS text and frame intervals, silence, duration and delayed audio. A successful encode missing expected audio rolled back. Archive inspection passed without FFmpeg and detected an invalid stored MP4.
- **Task 006 timing on Windows.** Importing one disposable five-second, 480×270, 25 FPS clip with audio and watermark took 25.0 seconds before simplification and 14.4 seconds afterward. Each run timed import only. This single comparison uses the local FFmpeg build and does not measure Pi throughput.

- **Task 005 on Windows.** The focused suite ran 130 tests with 128 passes, one POSIX-only skip and one Syncthing loopback skip. Disposable vault tests cover conflict-only references, excluded directories, temporary skips, recovery with a conflicting metadata file, and dry-run parity. Real-device topology remains unverified.

- **Task 004 on Windows.** The focused suite ran 157 tests with 156 passes and one POSIX-only filename skip. Two subprocess tests killed the importer after moving the original and after publishing the object. Coverage also includes partial note replay, dry-run, occupied restore paths, damaged journals and missing archive payloads. A disposable MP4 recovered under changed preferences with identical original and preview bytes and passed explicit verification.
- **Staging order regression.** The old assertion required a valid randomly named stage to sort before a malformed neighbor. Recovery can stop at the first unresolved journal. Fixed UUIDs now exercise both orders and check that the original and malformed journal survive.

- **Task 003 on Windows.** Focused tests ran 137 cases. 136 passed and the POSIX-only filename case was skipped. Coverage included malformed JSON, atomic replacement, rollback, manual retry, and a second process taking the vault lock after an interrupted importer exited. A disposable PNG/MP4 import also verified under changed threshold, dimensions, image quality/method, video CRF/preset and watermark settings. Both stored previews retained identical bytes and modification times.
- **Task 002 on Windows.** Focused archive, configuration and CLI tests passed (53). Importer, vault, locking, platform and transaction tests passed (63 passed, one POSIX-only skip). The preview, media eligibility and watermark tests passed (27), including real WebP and FFmpeg/FFprobe runs for video duration, VFR and delayed audio. The threshold regression imports into both storage classes and verifies them after changing the setting. No Pi or Syncthing loopback run was performed for this task.
- **Previous full Windows run at `8bee1ef`.** The recorded full run of `python -m unittest discover -s tests -v` discovered 178 tests. 177 passed, one POSIX-only filename test was skipped, and there were zero failures or errors. This run included the loopback test.
- **Raspberry Pi.** An earlier Debian 12 / FFmpeg 5.1.9 run reported nine errors and one failure in 171 tests. The subsequent fixture and timing fixes passed 12 focused video tests on Windows with FFmpeg 5.1.2. The corrected code, including `8bee1ef`, still needs a Pi run.
- **Infrastructure.** No production-vault import or four-device verification has been recorded. Confirm that large originals can reach both permanent archive devices while the VPS excludes them. Exact retrieval routes, authentication, Android file access and per-device cache sizes remain open.

The [implementation plan](IMPLEMENTATION_PLAN.md) assigns the remaining work.
