# madObsidian specification

This document defines the approved target for one trusted user with one vault. The existing CLI already imports referenced media and produces previews. The CLI verifies UUID objects directly. New recovery and conflict behavior, retrieval services and the plugin are pending. Consult the [progress record](PROGRESS.md) for implementation status and the [README](../README.md) for commands supported today.

## Operating model

| Device | Vault and media responsibilities |
| --- | --- |
| Raspberry Pi | Primary importer, permanent full-resolution archive and future authenticated retrieval service. Plan a daily import at 04:00 while the vault is idle, preceded by a daily full-vault RAR backup. Backup implementation and scheduling are separate operational work. |
| Windows PC | Obsidian client, permanent full-resolution archive, occasional manual imports and future plugin. |
| VPS | Syncthing intermediary and future authenticated caching proxy. Large archived originals are retained only as cache entries. |
| Android | Obsidian client that creates notes and attaches images and videos in Incoming. Future plugin and device-local cache provide on-demand access to large originals. |

Only one device imports at a time. Let synchronization converge before switching importers. Protect original bytes against ordinary failures. Derived data can be regenerated. Design formats for an empty archive without backward compatibility or migrations. This assumption grants no permission to modify existing data.

## Synchronization boundary

- **All four devices** synchronize Markdown notes, the entire resolved Incoming directory, per-object metadata, optimized previews, small archived originals and the vault-root failed-import exclusions file.
- **Windows and Pi** synchronize the complete permanent archive, including large originals. VPS and Android exclude each published object's `originals/` directory and fetch large originals on demand.
- **Local only** includes unpublished staging on every device, caches and their inventories, logs, locks and machine configuration. Prefer local recovery artifacts where practical. Task 4 settles where a journal lives across publication and how synchronization interacts with recovery.
- Use simple directory exclusions. The actual ignore rules, peers and route for Windows–Pi full-archive synchronization require real-device verification.

## Objects, links and configuration

Resolve a known UUID at `<objects_directory>/<uuid>/metadata.json`. The required `original_path` is exactly `shared/<original_filename>` or `originals/<original_filename>` within that object. Metadata also records the original size, SHA-256, extension, MIME type and import timestamp. The threshold selects storage at import. Import and preview settings apply to future imports only. Changing the threshold, dimensions, image quality, video encoding or watermark settings preserves existing objects and their previews. It never triggers regeneration. An explicit read-only `verify` checks objects on permanent archive hosts.

| Original size | Object contents under `objects/<uuid>/` | Note reference |
| --- | --- | --- |
| Below threshold | `metadata.json` and `shared/<filename>` | Link or embed the shared original. |
| At or above threshold | `metadata.json`, `originals/<filename>` and `previews/preview.webp` or `previews/preview.mp4` | Display or link the preview and provide a stable `madobsidian://UUID` link to the original. |

Keep the Incoming fallback and objects path, small-file threshold, image and video dimensions, WebP quality and method, video CRF and preset, watermark settings and useful FFmpeg/FFprobe executable overrides. Keep Obsidian's in-vault attachment folder precedence. WebP, MP4, H.264 and AAC are fixed. Task 5 removes the current `allow_unrelated_syncthing_conflicts` switch. Report misconfiguration in terms of the setting the user can fix.

## Import selection and Markdown

Import regular, supported images and videos from Incoming, including subdirectories, when an active reference identifies them. Skip hidden, excluded and unreferenced media. Honor wikilinks, embeds and supported inline Markdown links, including note-relative paths. Leave ambiguous originals in Incoming and identify the references the user must qualify.

Use the same selection for import and dry-run. Dry-run reports planned moves, note edits and pending recovery without changing vault contents. Discover and rewrite active references in ordinary notes and Syncthing Markdown conflict copies alike. A conflict copy can be the only note referencing a file. Preserve its filename, unrelated text, link labels and inactive references, including code, comments and frontmatter. Leave merging, resolution and deletion to the user. Exclude backup trees such as `.stversions` and application internals such as `.obsidian` from Markdown processing.

Skip affected Incoming media while conflicted or incomplete. Other eligible files can proceed. Ignore unrelated conflicts and unfinished transfers. Report conflicts affecting managed archive metadata or recovery information and stop the affected operation if its inputs are ambiguous. Scope checks to the data the operation needs.

## Import transaction and recovery

Acquire one local per-vault OS lock for archive-modifying operations, including recovery and exclusion updates. Attempt acquisition once. A busy import reports a skip and exits successfully. Read-only verification uses the same lock and returns a nonzero status if it cannot run. Status needs no lock. The persistent lock file lives beside the vault and the OS releases ownership when the process exits. The operator coordinates devices. A separate exclusions lock, distributed locks and retry queues have no role.

1. Identify the eligible original and its targeted note edits. Record sufficient recovery information to locate the original and finish those edits.
2. Move the original into unpublished staging with a same-filesystem, no-overwrite rename. Compute the original's SHA-256 once on a normal successful import. Initial hashing and journaling may be reordered if recovery still protects the original.
3. Generate the required preview and write object metadata. Publish the prepared staging directory with a no-overwrite rename to its UUID.
4. Apply targeted Markdown edits atomically. Remove the journal once all pending work completes.

Use directory location and journal presence to decide what remains. Keep journal contents small and use atomic file replacement where an existing file changes.

| State after interruption | Recovery action |
| --- | --- |
| Unpublished staging | Restore the original to its Incoming path when safe. Respect an occupied destination and preserve conflicting evidence. |
| Published UUID with a pending journal | Finish outstanding note edits when they can be identified safely. Recognize edits already applied, including after a partial update of several notes. |
| Missing or conflicting evidence in either location | Preserve available originals and recovery information. Report the affected paths for manual intervention. |

Recovery can recalculate a checksum to resolve uncertainty. Never automatically discard potentially unique original media. Report per-file failures and continue independent work where practical.

## Shared failed-import exclusions

At the vault root, `madobsidian_exclusions.json` is a UTF-8 JSON object. Keys are readable Incoming-relative paths with slash separators. Each value explains the failure to the user.

```json
{
  "photos/кадр.jpg": "Unable to decode image",
  "videos/recording.mp4": "FFmpeg encoding failed"
}
```

Write the file by simple atomic replacement under the vault lock. Synchronize it across all four devices. A missing file or empty object means all paths may be considered. Reject malformed content before processing files and preserve it for correction. Edit the file between runs. Removing an entry authorizes retry. The format has no hashed keys, embedded encoding or migration from older files.

If required preview generation fails, keep or safely restore the original in Incoming, leave its Markdown references intact, record the failure reason and continue with other eligible files. An ambiguous restoration follows manual recovery. Publish only objects with their required preview.

## Media processing and integrity inspection

- Images use WebP, respect EXIF orientation, preserve transparency and fit the configured dimension without enlarging. For animated images use the first frame. Retain the configurable watermark.
- Videos use full-length H.264 MP4 with AAC when audio exists. Retain the proven FFmpeg timing, variable frame intervals, relative audio start, orientation, scaling, even dimensions and watermark behavior on Windows and Pi.
- During import, use successful FFmpeg execution, nonempty output and lightweight FFprobe stream checks. Avoid repeat hashing and decoding of previews and routine frame-by-frame comparisons. Exercise duration, variable frame timing and A/V synchronization in development tests.
- Users can run read-only `verify` to inspect metadata, original size and SHA-256, required previews and incomplete objects. It may perform deeper media checks and reports actionable local problems. Verification never repairs or deletes an original.

## Future original-media access

**Raspberry Pi service.** Provide a small authenticated, read-only HTTP API that accepts a UUID, resolves the object via its metadata and serves its permanent original. Clients cannot supply filesystem paths or modify or delete objects. Prefer a purpose-built API. Consider WebDAV only if it concretely simplifies this use case. A database, multiple accounts and an administrative web UI are outside scope. Add range requests or resume support only for a demonstrated need.

**VPS proxy.** Authenticate retrieval requests. Serve a cached original on a hit and fetch it from the Pi on a miss. Keep the cache outside the synchronized vault and independent of the permanent archive.

**Obsidian plugin.** Recognize `madobsidian://UUID`. Open a permanent local original when available, then try a local cached copy. Otherwise offer **Download original**. Display progress, failures and a retry action. Verify downloaded bytes against the object's SHA-256 before making the file available. Maintain local cache information. Permanent archive management and media conversion belong to the importer. Prototype Android link handling, local file opening, download progress and cache access before fixing the plugin design.

**Cache inventory and eviction.** On each caching device, keep a local `cached-objects.json` keyed by UUID. Each entry records size in bytes, last access in UTC ISO 8601 and a Boolean pinned flag. Update access time when serving or opening an object. Reconcile missing files and stale inventory with the local cache contents. The inventory describes only that device's disposable copies.

1. Give each device its own configurable size limit. Evict expired unpinned originals even when under budget. The default maximum unpinned age is 12 months from last access.
2. If still over budget, evict least recently accessed unpinned originals first. Count pinned objects toward occupancy and keep them even if their total exceeds the limit.
3. Protect active downloads and files being opened. Eviction only removes cache copies. Prefer cleanup on startup or successful download.

Authentication details, network routes, concrete per-device size limits and Android implementation depend on later design and prototype results. Markdown-level pinning is outside scope.
