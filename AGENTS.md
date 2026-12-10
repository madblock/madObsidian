# Working on madObsidian

Design for one trusted user, one vault and the known Windows, Raspberry Pi, VPS and Android devices. Prefer the simplest maintainable implementation that protects original media during ordinary failures. Previews and caches are replaceable.

## Development autonomy

The user authorizes routine development in `H:\Python\madObsidian\` on `develop`, including `origin/develop`. Proceed within the requested scope without asking for approval for individual operations. This standing authorization is subject to the execution environment's technical restrictions.

- Read, create, edit, move and delete project files as appropriate, including source, tests, documentation and build configuration. Preserve unrelated user-owned files and changes.
- Install project-local dependencies, build the Python application and Obsidian plugin, run tests, diagnostics and development utilities, and create or remove disposable test fixtures.
- Run ordinary Git operations, including status, diff, log, add, commit, fetch, pull and push. Make reasonable implementation decisions within the agreed architecture and correct concrete defects discovered during development.

Develop new features here on `develop`. For ordinary runtime qualification, deploy only candidate `main.js` and `manifest.json` to the main Windows vault plugin directory. Preserve settings, notes, originals and unrelated vault contents. Use the temporary vault for destructive tests, isolated experiments and automated fixtures. The user makes the acceptance decision. Record what the user accepted and review the full delta from production. Release only accepted functionality. Included experimental diagnostics must be documented as unqualified and isolated from ordinary operation.

After acceptance, run regression tests, bump the shared application and plugin release version, commit and push development, integrate the accepted changes into `master` (prefer a fast-forward), push production and publish an annotated release tag. Deploy the tagged plugin build to `H:\madObsidian\vault\.obsidian\plugins\madobsidian\` and resume work on `develop`. Acceptance authorizes these release operations without another approval. Use patch versions for corrections, minor versions for accepted new functionality and 1.0.0 for the first complete, qualified end-to-end implementation.

Never force-push or rewrite published history. Windows production deployment covers the two plugin distributables. Preserve settings, notes, originals and metadata. Separate authorization is required to change other production data, access or modify the Raspberry Pi, VPS2 or Android, modify other files outside the workspace and qualification vault (except ordinary tool-managed caches), install or upgrade system-wide software or materially change the architecture.

## Format changes

madObsidian is a personal-use system. Choose formats as for an empty archive. Omit backwards compatibility, migration tooling, legacy detection, compatibility branches and automatic conversion. Generate and handle `[original](obsidian://madobsidian?id=UUID)` for archived large originals. Remove superseded experimental implementations, handlers and their tests. Leave previously generated Markdown links untouched.

## Development practice

- Inspect Git status, relevant source, documentation and existing diffs before editing. Preserve user changes, untracked files and local artifacts. Keep edits within the requested scope.
- State the intended behavior and affected files. Assess the side effects of commands and external access. Ask for a decision when a material ambiguity or a change in scope remains.
- Prefer straightforward code and useful settings. Avoid repeated scans, hashes and decodes and speculative recovery paths. Explain a new dependency when it materially simplifies the work.
- Keep CLI, archive, vault integration and media responsibilities clear. Handle ordinary per-file failures automatically and continue where safe. Preserve originals and recovery information when manual intervention is needed.
- Use the existing Python environment. Exercise meaningful behavior with focused tests and remove tests for superseded behavior. Investigate nondeterministic failures. Run full suites at integration milestones and verify Windows and Raspberry Pi behavior when relevant. Use real infrastructure for synchronization milestones.
- Update affected documentation. Report changed files, commands and results, remaining limitations and Git status. Keep credentials out of command output and reports.

The [specification](docs/SPECIFICATION.md) defines the target. The [progress record](docs/PROGRESS.md) tracks what the code implements and what has been verified.
