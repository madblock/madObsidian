# Implementation plan

Develop on `develop`. The sequence below keeps the proposed order. Task 2 removes fixed archive and media options. The conflict switch stays with the behavior it controls until Task 5. Each implementation task updates its affected tests and documentation.

| Task | Deliverable and check |
| --- | --- |
| 1. Documentation rebaseline | Record the personal-use architecture, current behavior and verification gaps. Check links, scope and Git whitespace. Documentation only. |
| 2. Archive and configuration | Remove index scanning, status and conflict checks for the index, index rebuilding and legacy object layouts. Resolve UUIDs from object metadata. Retain read-only verification. Drop fixed format/codec settings from code and examples while preserving the encoder's effective values. |
| 3. Exclusions and lock | Replace hashed INI entries with shared UTF-8 JSON path-to-reason entries. Use one local vault lock. Exercise contention, Unicode subpaths, manual retry and a failed preview in a mixed batch. |
| 4. Import and recovery | Design journal placement across publication and synchronization. Replace phase tracking with staging versus UUID location, a small journal and one normal original hash. Exercise safe restoration, partial note updates, repeated recovery and an occupied destination. |
| 5. Markdown and conflicts | Share candidate selection between import and dry-run. Discover active note references without rescanning every note per candidate. Include conflict notes, skip backup and internal trees, localize transfer checks and remove the conflict option. |
| 6. Runtime media checks | Replace full timeline comparisons on the import path with lightweight stream checks. Preserve encoding and watermark behavior, including timing information currently used for the watermark. Exercise real VFR, duration and A/V fixtures. |
| 7. Test cleanup and platform integration | Remove remaining obsolete compatibility cases, redundant fault permutations and the routine Syncthing loopback requirement. Resolve the order-dependent recovery assertion. Run full Windows and Raspberry Pi suites and record actual results. |
| 8. First vault import and real sync | With separate authorization for infrastructure and production data, verify actual ignore rules and the Windows–Pi full-archive path. Review dry-run, perform the first real import and check convergence and device-local exclusions on all four devices. |
| 9. Plugin prototype | Test UUID link activation, opening a local original, downloading with progress and storing/reopening a file on Android. Use the results to settle plugin and filesystem integration. |
| 10. Pi retrieval and VPS proxy | Implement authenticated read-only UUID retrieval and proxy cache hits/misses. Finalize routes and authentication. Confirm the proxy cache stays outside the vault. |
| 11. Plugin and Android cache | Implement local lookup, download, progress, failure/retry and SHA-256 verification. Implement and exercise device-local inventory, pinning, age/size eviction and reconciliation on caching devices. |
| 12. End-to-end workflow | Exercise Android attachment creation, Pi import, vault convergence, Windows local opening and Android retrieval through the VPS, including a cached repeat open. |

The Pi's planned pre-import RAR backup and daily scheduling are separate operational work. Integration into `master`, deployment, Pi access and changes to production data require separate authorization.
