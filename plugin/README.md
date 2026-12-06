# madObsidian original-media prototype

## Windows build and installation

1. Create a disposable local Obsidian vault outside Syncthing. Close other vaults during URI testing so dispatch to another open vault cannot mask the result.
2. In PowerShell from the repository root, run `cd plugin`, `npm.cmd ci`, `npm.cmd run build` and `npm.cmd test`. Build runs `npm.cmd run check` (strict TypeScript checking) and bundles CommonJS with esbuild. The lockfile and sources are committed. The generated bundle can be reproduced locally.
3. Create `<test vault>/.obsidian/plugins/madobsidian/`. Copy exactly `plugin/main.js` (generated) and `plugin/manifest.json` (tracked) there. Reload Obsidian, open Settings → Community plugins, allow community plugins in this vault and enable **madObsidian**. Rebuild, recopy and reload after edits.
4. Copy a disposable importer-generated large object, including its UUID folder, into `<test vault>/objects/`. Use an image or video with a recognizable Unicode filename. Copy `test-note.md` into the vault and replace both sample UUIDs with the folder name. Include a small object under its own UUID for the shared-file check.

The project follows the TypeScript/esbuild layout of the [official sample](https://github.com/obsidianmd/obsidian-sample-plugin). The manifest floor of 1.1.1 matches the pinned public API declarations used to type-check the plugin, including the vault adapter, protocol handler and workspace leaf APIs. Actual app versions need qualification.

## Windows qualification

| Exercise | What to record |
| --- | --- |
| Run **madObsidian: Open original by UUID** from the command palette for each object. | Check platform, UUID, metadata path, recorded path and local availability. For a common Windows image or video confirm the associated application displays the correct original. Compare its hash before and after if desired. |
| Click each test-note link in Reading View, then Ctrl+click each in Live Preview. | For each of the four cases record the Obsidian version, view, link, any OS prompt, diagnostic notice and actual viewer. Check that one activation produces one open. |
| Close the viewer, then move only the disposable large original outside the vault. Repeat lookup, leaving metadata and preview in place. | Expect the exact recorded path, local original absent, preview filename, retrieval unavailable and opening not attempted. Move the preview out as well and repeat to distinguish missing preview. |
| Try a malformed UUID, an unknown UUID, malformed JSON, a mismatched metadata ID and an escaping original_path in disposable metadata. | Expect a diagnosis and no open. Restore the disposable files between cases. |

## Lookup and opening

Each entry point reads `objects/<uuid>/metadata.json` through the vault adapter. Lookup validates the ID and uses the recorded path only if it names the recorded filename directly under `shared/` or `originals/`. It checks file presence with `stat`. For an absent large original it checks the two importer preview names. The plugin reads only the metadata fields needed for lookup. Archive verification belongs to the CLI.

Windows uses the desktop filesystem adapter and Electron `shell.openPath` for common image and video extensions after checking the resolved filesystem location. Its success message means Windows accepted the launch request. Other formats and mobile use an indexed `TFile` with `WorkspaceLeaf.openFile`. Playback depends on the viewer and codec. The plugin makes no archive writes.

The native URI dispatches through `registerObsidianProtocolHandler("madobsidian", ...)`. The custom URI experiment uses a Markdown postprocessor to change the destination of matching rendered anchors to the native URI in memory. Stored Markdown retains the importer link. This needs a rendered anchor delivered to the hook. Live Preview may activate editor syntax directly, and Obsidian may filter a custom scheme before rendering. There is no global click listener or OS scheme registration. Prefer the native URI if the custom form fails in either view. Decide after Windows and physical Android qualification. [Obsidian plugin API](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts)

## Physical Android investigation

Repeat the two-view link matrix using the device's normal tap gesture. Test a synchronized small original and a metadata/preview-only large object. Confirm adapter reads, vault indexing, in-app image display and video playback. Determine whether external opening requires an Android content URI, permission grant or platform bridge.

For a subsequent download prototype, measure peak memory for large videos. Obsidian's `requestUrl` exposes an ArrayBuffer and adapter `writeBinary` accepts a complete buffer. Establish whether streaming with progress and bounded memory is possible on-device. Test permissions, persistence across restart, hidden-folder access and playback from a vault-local `.madobsidian-cache/`, including whether an unindexed file can be opened via a resource URI. If adopted, exclude this directory from both Syncthing and Restic. Android scoped storage and external app permissions require real-device tests. Cache location, transfer mechanism and final link format remain open.
