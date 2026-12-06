# Architectural decisions

These decisions govern new work. The [specification](SPECIFICATION.md) defines the behavior and the [progress record](PROGRESS.md) identifies pending changes.

| Decision | Rationale |
| --- | --- |
| Design for one trusted user, one vault and known devices. Choose formats as for an empty archive, including the original-media URI shared by the importer and plugin. | This unpublished personal system can retire experimental formats without legacy readers or migrations. Actual user data still needs protection. |
| Keep a permanent archive on Windows and Pi. Sync Incoming to every device and exclude large archived originals on VPS and Android. | Android can contribute attachments, all clients can use previews, and only the two archive devices require permanent storage for large media. |
| Address objects by UUID and keep authoritative metadata, including the original SHA-256, beside each original. Use the recorded object-relative path for existing originals. | A UUID determines the directory, and its metadata records the import-time storage choice. This keeps lookup direct and permits future threshold changes. |
| Use a private stage, a published UUID directory and a small journal. Hash each original once on success. | Publication by rename establishes whether recovery should restore the source or finish note edits. Extra reads are worthwhile when recovery needs evidence. |
| Use one nonblocking local vault lock and a shared, atomically replaced JSON exclusions map. | A single local writer can update readable path-to-reason entries safely. A scheduled import can skip a busy vault. The operator edits exclusions between runs and lets sync converge before switching importers. |
| Treat live Markdown conflict copies as notes and scope transfer checks to affected data. | A conflict note may contain the only reference to a new attachment. Unrelated conflicts need no importer action. |
| Apply encoding and watermark settings to future imports only. Keep proven preview encoding, with inexpensive runtime checks and deeper explicit verification or timing tests. | Original bytes are irreplaceable. Existing previews remain usable when preferences change. Exhaustive checks slow the daily Pi import. |
| Resolve unavailable originals through authenticated UUID retrieval on the Pi and a caching VPS proxy. Prototype Android behavior first. | A small read-only API and plugin cover the intended access path. Device-local inventories support pinning and eviction without adding shared archive state. |
