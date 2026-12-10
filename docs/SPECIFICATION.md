# madObsidian specification

This document defines the approved target for one trusted user with one vault. The CLI imports referenced media, produces previews and verifies UUID objects directly. The plugin provides qualified Windows local access. Retrieval services are pending. Consult the [progress record](PROGRESS.md) for implementation status and the [README](../README.md) for commands supported today.

## Operating model

| Device | Vault and media responsibilities |
| --- | --- |
| Raspberry Pi | Primary importer, permanent full-resolution archive and future authenticated retrieval service. Run a daily workflow at 04:00 Europe/Moscow, importing after a successful Restic vault backup. |
| Windows PC | Obsidian client, permanent full-resolution archive, occasional manual imports and associated-viewer opening through the plugin. |
| VPS2 | Syncthing intermediary and future authenticated caching proxy. Large archived originals are retained only as cache entries. |
| Android | Obsidian client that creates notes and attaches images and videos in Incoming. Future plugin and device-local cache provide on-demand access to large originals. |

Only one device imports at a time. Let synchronization converge before switching importers. Protect original bytes against ordinary failures. Derived data can be regenerated. Design formats for an empty archive without backward compatibility or migrations. This assumption grants no permission to modify existing data.

Restic backups of the permanent archive must include all originals in `objects/<uuid>/shared/` and `objects/<uuid>/originals/`, regardless of age. Start each annual repository with the full permanent archive. Retiring an old repository expires its snapshot history. The media stay in the archive and in subsequent backups. Only redundant device-local downloads in `.madobsidian-cache/` qualify for a cache-copy exclusion.

## Synchronization boundary

- **All four devices** synchronize Markdown notes, the entire resolved Incoming directory, per-object metadata, optimized previews, small archived originals and the vault-root failed-import exclusions file.
- **Windows and Pi** synchronize the complete permanent archive, including large originals. VPS and Android exclude each published object's `originals/` directory and fetch large originals on demand.
- **Local only** includes unpublished staging on every device, caches and their inventories, logs, locks and machine configuration. The journal stays inside the object. Publication makes a pending journal eligible to synchronize with its object.
- Use simple directory exclusions. The deployed ignore rules and Windows–Pi full-archive route are recorded in [project progress](PROGRESS.md).

## Objects, links and configuration

Resolve a known UUID at `<objects_directory>/<uuid>/metadata.json`. The required `original_path` is exactly `shared/<original_filename>` or `originals/<original_filename>` within that object. Metadata also records the original size, SHA-256, extension, MIME type and import timestamp. The threshold selects storage at import. Import and preview settings apply to future imports only. Changing the threshold, dimensions, image quality, video encoding or watermark settings preserves existing objects and their previews. It never triggers regeneration. An explicit read-only `verify` checks objects on permanent archive hosts.

| Original size | Object contents under `objects/<uuid>/` | Note reference |
| --- | --- | --- |
| Below threshold | `metadata.json` and `shared/<filename>` | Link or embed the shared original. |
| At or above threshold | `metadata.json`, `originals/<filename>` and `previews/preview.webp` or `previews/preview.mp4` | Display or link the preview and append `[original](obsidian://madobsidian?id=UUID)`. |

Keep the Incoming fallback and objects path, small-file threshold, image and video dimensions, WebP quality and method, video CRF and preset, watermark settings and useful FFmpeg/FFprobe executable overrides. Keep Obsidian's in-vault attachment folder precedence. WebP, MP4, H.264 and AAC are fixed. Report misconfiguration in terms of the setting the user can fix.

## Import selection and Markdown

Import regular, supported images and videos from Incoming, including subdirectories, when an active reference identifies them. Skip hidden, excluded and unreferenced media. Honor wikilinks, embeds and supported inline Markdown links, including note-relative paths. Leave ambiguous originals in Incoming and identify the references the user must qualify.

Use the same selection for import and dry-run. Dry-run reports planned moves, note edits and pending recovery without changing vault contents. Discover and rewrite active references in ordinary notes and Syncthing Markdown conflict copies alike. A conflict copy can be the only note referencing a file. Preserve its filename, unrelated text, link labels and inactive references, including code, comments and frontmatter. Leave merging, resolution and deletion to the user. Exclude backup trees such as `.stversions` and application internals such as `.obsidian` from Markdown processing.

Skip affected Incoming media while conflicted or incomplete. Other eligible files can proceed. Ignore unrelated conflicts and unfinished transfers. Report conflicts affecting managed archive metadata or recovery information and stop the affected operation if its inputs are ambiguous. Scope checks to the data the operation needs.

## Import transaction and recovery

Acquire one local per-vault OS lock for archive-modifying operations, including recovery and exclusion updates. Attempt acquisition once. A busy import reports a skip and exits successfully. Read-only verification uses the same lock and returns a nonzero status if it cannot run. Status needs no lock. The persistent lock file lives beside the vault and the OS releases ownership when the process exits. The operator coordinates devices. A separate exclusions lock, distributed locks and retry queues have no role.

1. Plan the UUID, portable archive filename, storage class and counted edits to active references. Create `objects/.incomplete-<uuid>/` and write its `transaction.json` atomically before moving the original.
2. Rename the original into staging without overwriting. Hash the staged original once, generate any required preview and write `metadata.json` with the original's SHA-256. Publish by renaming the whole stage to `objects/<uuid>/` without overwriting. Both moves require the same filesystem.
3. Apply the planned edits to the current notes by atomic replacement. Remove the journal after the final note succeeds. A published UUID directory without a journal represents a completed import.

A small-file import writes this UTF-8 journal once before moving the original.

```json
{
  "id": "16f4ef43-d6e3-43c1-8c37-a2ae9a59927f",
  "source": "Incoming/photo.jpg",
  "original_path": "shared/photo.jpg",
  "size_bytes": 4352,
  "markdown": {
    "Notes/day.md": [
      {"old": "[[photo.jpg]]", "new": "[[objects/16f4ef43-d6e3-43c1-8c37-a2ae9a59927f/shared/photo.jpg]]", "count": 1}
    ]
  }
}
```

Source and note paths are vault-relative. The object-relative `original_path` records the import-time storage decision. The byte count detects a truncated or unexpected original before restoring or finalizing. The edit counts distinguish pending references from ones already replaced. Completed object metadata remains authoritative.

| Location at the start of import | Recovery |
| --- | --- |
| Unpublished stage | Restore the staged original to the recorded Incoming path by no-overwrite rename. If both copies exist, compare their sizes and hashes before discarding a redundant copy. If the original is already in Incoming, clean up recognized staging artifacts. Keep the journal until cleanup finishes. An empty abandoned stage can be removed. |
| Published UUID with a journal | Check the recorded layout against metadata, the original's size and the required preview. On replay, validate the existing preview before editing notes. Apply outstanding replacements to active references and retain unrelated text. Replaying a fully updated note leaves it alone. |

An interrupted rollback leaves the original eligible for the next import. A known processing failure is excluded only after the original is safe in Incoming. Unknown staging contents, malformed journals, conflicting originals, missing object files or changed reference counts stop recovery and identify the paths to inspect. Preserve the files and journal for manual investigation. A dry-run lists pending recovery separately from new imports and skips preview decoding. Explicit `verify` provides full original-content integrity checks.

Finish published transactions on a permanent archive host after synchronization converges. Recovery uses the recorded layout and existing preview across changes to import preferences. A changed Incoming or objects directory may require restoring the original path configuration.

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
- A successful Pillow save and a nonempty WebP suffice for image import. Video import requires a successful FFmpeg encode and a nonempty MP4. One FFprobe inspection checks H.264, the requested canvas dimensions, positive video duration and the expected AAC audio or silence.
- With video watermarking enabled, one source video frame scan supplies presentation intervals for VFR detection and the frame count for average FPS. If the stream lacks a duration, the same timestamps supply it. The scan retains its one-million-frame limit. Disabling the watermark skips the frame scan. Stream metadata still supplies the encoder time base, display rotation, dimensions and audio sample rate.
- Development tests compare source and output frame timing, duration and A/V offsets. Read-only `verify` on permanent archive hosts checks UUID layout, metadata, original size and SHA-256, required preview readability and incomplete transactions. It opens each required WebP once and uses MP4 stream inspection. Frame-by-frame playback integrity and exact timeline equivalence are outside its scope.

## Future original-media access

**Raspberry Pi service.** Provide a small authenticated, read-only HTTP API that accepts a UUID, resolves the object via its metadata and serves its permanent original. Clients cannot supply filesystem paths or modify or delete objects. Prefer a purpose-built API. Consider WebDAV only if it concretely simplifies this use case. A database, multiple accounts and an administrative web UI are outside scope. Add range requests or resume support only for a demonstrated need.

**VPS proxy.** Authenticate retrieval requests. Serve a cached original on a hit and fetch it from the Pi on a miss. Keep the cache outside the synchronized vault and independent of the permanent archive.

**Original-media URI.** The importer emits `[original](obsidian://madobsidian?id=UUID)`. The plugin registers the native action with `registerObsidianProtocolHandler`. Reading View and Live Preview show a single actionable label for the URI regardless of its stored caption. The label reflects availability on the device. Source editing preserves the underlying Markdown.

**Task 010 network decision.** Reuse the user's VPS2 Caddy reverse proxy, DuckDNS hostname `algol64.duckdns.org`, existing HTTPS reverse-proxy connectivity to Raspberry Pi services and HTTP Basic Authentication configuration. The proposed public route is `GET /madobsidian/objects/UUID/original`. Caddy will terminate HTTPS and authenticate with separate madObsidian credentials. A small VPS2 caching proxy will serve hits and forward misses to the read-only Pi service. Android will cache the response on demand. Existing infrastructure suffices. Keep secrets out of synchronized plugin settings, source, Git and logs. Select credentials, ports, private addresses and Caddyfile details in Task 010.

**Obsidian plugin.** Open a permanent local original when available, then try a local cached copy. Otherwise offer **Download original**. Display progress, failures and a retry action. Verify downloaded bytes against the object's SHA-256 before making the file available. Maintain local cache information. Permanent archive management and media conversion belong to the importer. Prototype Android link handling, local file opening, download progress and cache access before fixing the plugin design.

**Cache inventory and eviction.** On each caching device, keep a local `cached-objects.json` keyed by UUID. Each entry records size in bytes, last access in UTC ISO 8601 and a Boolean pinned flag. Update access time when serving or opening an object. Reconcile missing files and stale inventory with the local cache contents. The inventory describes only that device's disposable copies.

1. Give each device its own configurable size limit. Evict expired unpinned originals even when under budget. The default maximum unpinned age is 12 months from last access.
2. If still over budget, evict least recently accessed unpinned originals first. Count pinned objects toward occupancy and keep them even if their total exceeds the limit.
3. Protect active downloads and files being opened. Eviction only removes cache copies. Prefer cleanup on startup or successful download.

Concrete per-device size limits and Android implementation depend on qualification results. Markdown-level pinning is outside scope.
