# Implementation plan

Develop on `develop`. Tasks 1 through 6 completed the architectural simplification. Windows verification is complete. Manual Pi verification is next.

| Task | Deliverable and check |
| --- | --- |
| 1. Documentation rebaseline | Record the personal-use architecture, current behavior and verification gaps. Check links, scope and Git whitespace. Documentation only. |
| 2. Archive and configuration | Complete. The CLI verifies the current UUID layout using recorded original paths. Preview formats and codecs are fixed in code. |
| 3. Exclusions and lock | Complete. Shared JSON exclusions support manual retry. One non-blocking vault lock protects import, recovery and verification. |
| 4. Import and recovery | Complete. Stage location and journal presence determine recovery. Normal import hashes the staged original once. Windows tests cover restoration, interrupted publication and note replay. |
| 5. Markdown and conflicts | Complete. Import and dry-run share candidate selection. Discover active note references without rescanning every note per candidate. Include conflict notes, skip backup and internal trees, localize transfer checks and remove the conflict option. |
| 6. Runtime media checks | Complete. Video imports probe output streams and scan source frames only for watermark timing. Windows development tests exercise real VFR, duration and A/V fixtures. |
| 007A. Windows integration | Complete. Removed the two-peer loopback harness and verified the full remaining suite. |
| 7 remaining. Pi verification and final integration | Run the pinned candidate on Debian 12, record the full suite and investigate any failures. Integration into master requires separate authorization. |
| 8. First vault import and real sync | With separate authorization for infrastructure and production data, verify actual ignore rules and the Windows–Pi full-archive path. Review dry-run, perform the first real import and check convergence and device-local exclusions on all four devices. |
| 9. Plugin prototype | Test UUID link activation, opening a local original, downloading with progress and storing/reopening a file on Android. Use the results to settle plugin and filesystem integration. |
| 10. Pi retrieval and VPS proxy | Implement authenticated read-only UUID retrieval and proxy cache hits/misses. Finalize routes and authentication. Confirm the proxy cache stays outside the vault. |
| 11. Plugin and Android cache | Implement local lookup, download, progress, failure/retry and SHA-256 verification. Implement and exercise device-local inventory, pinning, age/size eviction and reconciliation on caching devices. |
| 12. End-to-end workflow | Exercise Android attachment creation, Pi import, vault convergence, Windows local opening and Android retrieval through the VPS, including a cached repeat open. |

The Pi's planned pre-import RAR backup and daily scheduling are separate operational work. Integration into `master`, deployment, Pi access and changes to production data require separate authorization.
