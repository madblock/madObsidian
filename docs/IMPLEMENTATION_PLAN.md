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
| 009C. Final URI and Android prototype | Importer and plugin use the native URI. Availability rendering and disposable HTTPS cache tests are ready for [Windows regression and physical Android qualification](../plugin/README.md). |
| 10. Pi retrieval and VPS2 proxy | Reuse existing Caddy, DuckDNS, Basic Authentication and Pi connectivity for the proposed UUID route. Implement read-only retrieval and cache hits/misses. Keep the proxy cache outside the vault. |
| 11. Plugin and Android cache | Implement local lookup, download, progress, failure/retry and SHA-256 verification. Implement and exercise device-local inventory, pinning, age/size eviction and reconciliation on caching devices. |
| 12. End-to-end workflow | Exercise Android attachment creation, Pi import, vault convergence, Windows local opening and Android retrieval through the VPS, including a cached repeat open. |

Follow the [development authorization](../AGENTS.md#development-autonomy) for branch operations, device access and production work.
