# Working on madObsidian

Design for one trusted user, one vault and the known Windows, Raspberry Pi, VPS and Android devices. Prefer the simplest maintainable implementation that protects original media during ordinary failures. Previews and caches are replaceable. Treat the archive as empty when choosing formats. Existing user data still requires explicit authorization to change.

- Inspect Git status, relevant source, documentation and existing diffs before editing. Preserve user changes, untracked files and local artifacts. Keep edits within the requested scope.
- Edit files only on request. Assess the side effects of commands and external access. Ask before taking actions outside the authorized scope.
- A clearly scoped implementation request authorizes that work. State the intended behavior and affected files. Ask for a decision when a material ambiguity or a change in scope remains.
- Prefer straightforward code and useful settings. Avoid repeated scans, hashes and decodes, speculative recovery paths, legacy compatibility and migration tools. Explain a new dependency when it materially simplifies the work.
- Keep CLI, archive, vault integration and media responsibilities clear. Handle ordinary per-file failures automatically and continue where safe. Preserve originals and recovery information when manual intervention is needed.
- Use the existing Python environment. Exercise meaningful behavior with focused tests and remove tests for superseded behavior. Investigate nondeterministic failures. Run full suites at integration milestones and verify Windows and Raspberry Pi behavior when relevant. Use real infrastructure for synchronization milestones.
- Update affected documentation. Report changed files, commands and results, remaining limitations and Git status. Keep credentials out of command output and reports.
- Develop on `develop` and use `master` for integrated checkpoints. Commit and push within explicit authorization. Obtain separate authorization for integration into `master`, tags, releases, deployment, Pi access and production-data operations. Preserve Git history and avoid destructive operations without explicit permission.

The [specification](docs/SPECIFICATION.md) defines the target. The [progress record](docs/PROGRESS.md) tracks what the code implements and what has been verified.
