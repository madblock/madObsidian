# Working on madObsidian

Design for one trusted user, one vault and the known Windows, Raspberry Pi, VPS and Android devices. Prefer the simplest maintainable implementation that protects original media during ordinary failures. Previews and caches are replaceable.

## Development autonomy

The user authorizes routine development in `H:\Python\madObsidian\` on `develop`, including `origin/develop`. Proceed within the requested scope without asking for approval for individual operations. This standing authorization is subject to the execution environment's technical restrictions.

- Read, create, edit, move and delete project files as appropriate, including source, tests, documentation and build configuration. Preserve unrelated user-owned files and changes.
- Install project-local dependencies, build the Python application and Obsidian plugin, run tests, diagnostics and development utilities, and create or remove disposable test fixtures.
- Run ordinary Git operations, including status, diff, log, add, commit, fetch, pull and push. Make reasonable implementation decisions within the agreed architecture and correct concrete defects discovered during development.

Obtain separate authorization to modify or integrate into `master`, rewrite published history, force-push, tag, release or deploy. Separate authorization is also required to change production vault contents or other existing user data, access or modify the Raspberry Pi, VPS2 or Android, modify files outside the workspace (except ordinary tool-managed caches), install or upgrade system-wide software, or materially change the agreed architecture.

## Format changes

madObsidian is an unpublished personal-use system. Choose formats as for an empty archive. Omit backwards compatibility, migration tooling, legacy detection, compatibility branches and automatic conversion. Once the final original-media URI is selected, have the importer emit it and the Obsidian plugin handle it. Remove superseded experimental implementations, handlers and their tests. Leave previously generated Markdown links untouched.

## Development practice

- Inspect Git status, relevant source, documentation and existing diffs before editing. Preserve user changes, untracked files and local artifacts. Keep edits within the requested scope.
- State the intended behavior and affected files. Assess the side effects of commands and external access. Ask for a decision when a material ambiguity or a change in scope remains.
- Prefer straightforward code and useful settings. Avoid repeated scans, hashes and decodes and speculative recovery paths. Explain a new dependency when it materially simplifies the work.
- Keep CLI, archive, vault integration and media responsibilities clear. Handle ordinary per-file failures automatically and continue where safe. Preserve originals and recovery information when manual intervention is needed.
- Use the existing Python environment. Exercise meaningful behavior with focused tests and remove tests for superseded behavior. Investigate nondeterministic failures. Run full suites at integration milestones and verify Windows and Raspberry Pi behavior when relevant. Use real infrastructure for synchronization milestones.
- Update affected documentation. Report changed files, commands and results, remaining limitations and Git status. Keep credentials out of command output and reports.

The [specification](docs/SPECIFICATION.md) defines the target. The [progress record](docs/PROGRESS.md) tracks what the code implements and what has been verified.
