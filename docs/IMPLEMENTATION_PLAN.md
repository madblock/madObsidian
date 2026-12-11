# Implementation plan

Develop on `develop`. Tasks 1 through 6 completed the architectural simplification. Task 007 completed cross-platform qualification. Task 008 deployment is complete. Plugin work may proceed while the user observes scheduled imports.

| Task | Deliverable and check |
| --- | --- |
| 1. Documentation rebaseline | Record the personal-use architecture, current behavior and verification gaps. Check links, scope and Git whitespace. Documentation only. |
| 2. Archive and configuration | Complete. The CLI verifies the current UUID layout using recorded original paths. Preview formats and codecs are fixed in code. |
| 3. Exclusions and lock | Complete. Shared JSON exclusions support manual retry. One non-blocking vault lock protects import, recovery and verification. |
| 4. Import and recovery | Complete. Stage location and journal presence determine recovery. Normal import hashes the staged original once. Windows tests cover restoration, interrupted publication and note replay. |
| 5. Markdown and conflicts | Complete. Import and dry-run share candidate selection. Discover active note references without rescanning every note per candidate. Include conflict notes, skip backup and internal trees, localize transfer checks and remove the conflict option. |
| 6. Runtime media checks | Complete. Video imports probe output streams and scan source frames only for watermark timing. Windows development tests exercise real VFR, duration and A/V fixtures. |
| 007A. Windows integration | Complete. Removed the two-peer loopback harness and verified the full remaining suite. |
| 007C. Pi verification and final integration | Complete. The user verified the Windows-qualified candidate on Debian 12. Integrated the qualified code into `master` by fast-forward. |
| 8. First vault import and real sync | Complete per user report. The initial unattended daily execution awaits observation. |
| 009A. Plugin foundation | Direct per-object lookup and local opening implemented. |
| 009B. Windows runtime qualification | User confirmed native URI activation, original resolution and associated viewers. |
| 009C–009E. Native URI and incremental release | The user accepted 009C.2 Windows runtime behavior for release 0.4.0. The user subsequently reported successful 0.4.0 operation on Android. |
| 10. WebDAV and device-local cache | Retrieval qualified by user on both platforms. External image and video opening qualified on physical Android. Direct default-app launch is blocked by the Obsidian 1.15.1 bridge. Cancellation and offline cache checks remain open. |
| 010F. Device-local credentials | User accepted OS-backed storage on Windows and Android and confirmed independent password replacement. Password rotation and the Caddy authentication update and reload are complete. [Runbook](DEVICE_CREDENTIALS.md) |
| 010F.1. Device-local settings | Only URL and username synchronize. Each device stores its cache limit in application storage. Physical two-device capacity qualification is pending. |
| Deferred Android improvement | Revisit persistent default application associations when the host offers a suitable mechanism. The current external chooser is accepted. |
| Deferred importer backlog | Add HEIC image input. Preserve the original and generate a suitable WebP preview using the existing image and watermark configuration. |
| 12. End-to-end workflow | Exercise Android attachment creation, Pi import, vault convergence, Windows local opening and Android retrieval through the VPS, including a cached repeat open. |

Follow the [development authorization](../AGENTS.md#development-autonomy) for branch operations, device access and production work.
