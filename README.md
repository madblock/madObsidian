# madObsidian

madObsidian imports images and videos referenced by Obsidian notes from the vault's attachment folder. Small attachments move into the archive and stay directly accessible. For larger attachments, notes display a preview and link to the original by UUID.

## Installation

The current CLI and Obsidian plugin release is `0.4.0`. From the checkout, create a Python 3.11+ virtual environment and install the package. Installation brings in Pillow (10.0 or newer). Generating video previews requires FFmpeg with libx264 and AAC support plus FFprobe. Video preview inspection in `verify` requires FFprobe.

**Windows PowerShell**

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e .
```

**Raspberry Pi / Linux**

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
```

## Current CLI

```text
madObsidian --version
madObsidian status [<vault>] [--config <ini>]
madObsidian import <vault> --dry-run [--config <ini>]
madObsidian import <vault> [--config <ini>]
madObsidian verify <vault-or-archive-root> [--config <ini>]
```

1. Use `status` to check the resolved attachment folder, archive directory, media tools, pending recovery count and exclusions.
2. Use `import <vault> --dry-run` to see candidates, proposed note diffs and pending recoveries. The real import moves originals, generates required previews and updates matching links. Keep Incoming and the object directory on the same filesystem.
3. Check the summary and the local `import.log` beside the vault for failures. The vault-root `madobsidian_exclusions.json` maps Incoming-relative paths to reasons, for example `{"photos/broken.jpg": "Unable to decode image"}`. Between runs, fix the cause and remove that entry to allow a retry. For an ambiguous basename, qualify the note link first. If recovery reports inconsistent files, retain the original and journal for inspection.
4. Run `verify` on Windows or the Pi, where permanent originals are present. Pass the vault or archive root and use `--config` if the objects directory or media tools are customized. Verification reads each UUID's `metadata.json`, follows `original_path`, and checks the original's size, SHA-256 and required preview. It reads stored WebP images with Pillow and inspects MP4 streams with FFprobe. A successful check does not guarantee every video frame plays correctly. The threshold, preview dimensions, quality, encoding and watermark settings apply to future imports only. Existing previews keep their bytes and remain verifiable.

Import and recovery share one local OS lock with verification. A busy import prints `Import skipped` and exits successfully. A busy `verify` reports that it skipped verification and exits with status 1. Both return immediately. `status` remains available while the lock is held.

## Current configuration

Built-in defaults apply when you omit `--config`. To override them, copy [config.example.ini](config.example.ini) to a machine-local INI file and pass its path. Obsidian's `.obsidian/app.json` setting `attachmentFolderPath`, when present, overrides `incoming_directory`. Both Incoming and objects must resolve to separate paths inside the vault.

| Section | Current defaults |
| --- | --- |
| `general` | `incoming_directory = Incoming`, `objects_directory = objects`, `small_file_threshold_bytes = 256000` |
| `images` | `max_dimension = 960`, `quality = 85`, `method = 6` |
| `videos` | `max_dimension = 400`, `video_crf = 25`, `preset = medium` |
| `watermark` | `enabled = true`, `font = bundled`, `position = bottom-left`, `font_size = auto`, `opacity = auto`, `margin = auto` |
| `tools` | `ffmpeg = auto`, `ffprobe = auto` |

Image previews use WebP. Video previews use H.264 in MP4 with AAC when audio is present.

For each executable, the corresponding `MADOBSIDIAN_FFMPEG` or `MADOBSIDIAN_FFPROBE` environment variable takes precedence over the INI setting. The default uses `PATH`. Relative executable paths in the INI resolve from its directory. The watermark uses bundled DejaVu Sans by default. [Font license](src/madobsidian/assets/DEJAVU-LICENSE.txt)

Import and dry-run read active references in ordinary Markdown notes and Syncthing conflict notes alike. Discovery skips the resolved Incoming and objects directories, unpublished stages, symlinks, the vault-root .madobsidian-cache, and directories named .obsidian, .stversions, .stfolder, .sttrash or .git. Incoming is reserved for media. Recognizable conflict copies and unfinished transfers defer the affected media until a later run. A conflict in shared exclusions or an unresolved transaction input requires attention. Unrelated archive and workspace conflicts allow import to proceed.

## Deployment on the four devices

Run imports on one device at a time. The Pi is the primary importer and Windows handles occasional manual imports. Allow Syncthing to converge before switching. The Pi's 04:00 Europe/Moscow workflow imports after a successful Restic backup. See the [deployment record](docs/PROGRESS.md) for restore results and outstanding unattended-run confirmation.

Include every permanent original under `objects/<uuid>/shared/` and `objects/<uuid>/originals/` in Restic vault backups regardless of media age. Annual repository retention controls the available snapshot history. Permanent originals continue into each new year's backups. Only redundant downloaded media under the device-local `.madobsidian-cache/` may be excluded as cache copies.

All four devices need notes, **Incoming and its contents**, object metadata, previews, small originals and the shared exclusions file. Android can therefore attach new photos and videos for the Pi to import. Keep large archived originals permanently on Windows and the Pi. VPS2 is the synchronization intermediary. Each plugin device keeps its own download cache.

These example local `.stignore` patterns assume the default vault layout. On **all four devices**, exclude the local cache and unpublished staging with these patterns.

```text
/.madobsidian-cache
/objects/.incomplete-*
```

On **VPS and Android only**, also exclude the large-original directories.

```text
/objects/*/originals
```

These root-anchored patterns match the named directories and all their contents. Replace /objects with the vault-relative archive prefix for a custom objects path. [Syncthing ignore patterns](https://docs.syncthing.net/users/ignoring.html#patterns) Leave Incoming and the shared exclusions file synchronized. Keep logs, locks, machine configuration, caches and cache inventories local. A pending journal synchronizes with its published UUID directory. Rerun import on a permanent archive host after convergence to finish pending note edits. Windows and Pi synchronize large originals directly as peers. A VPS that excludes large originals cannot relay those files.

## Windows production plugin

New large-media links use `[original](obsidian://madobsidian?id=UUID)`. The plugin shows local availability in Reading View and Live Preview. Release 0.4.0 local behavior is user-accepted on Windows and Android. The develop candidate adds private WebDAV retrieval and a device-local cache. See the [qualification guide](plugin/README.md) and [operational changes](docs/WEBDAV.md).

## Engineering documentation

Develop on `develop` in `H:\Python\madObsidian\` and qualify ordinary plugin runtime behavior in `H:\madObsidian\vault\`. Reserve `H:\Python\madObsidian-test-vault\` for isolated and destructive tests. After user acceptance, record the result, run regressions and version both components. Integrate the accepted release into `master`, push and tag it, deploy the tagged build to `H:\madObsidian\vault\`, then resume development on `develop`. See the [release authorization](AGENTS.md#development-autonomy) and [Pi update instructions](docs/PI_UPDATE_0.4.0.md).

- [Specification](docs/SPECIFICATION.md) and [decisions](docs/DECISIONS.md) define the approved target and its rationale.
- [Progress](docs/PROGRESS.md) records the current implementation, test evidence and open issues.
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md) and [acceptance criteria](docs/ACCEPTANCE_CRITERIA.md) guide upcoming work.
- [Changelog](CHANGELOG.md) records significant changes.
