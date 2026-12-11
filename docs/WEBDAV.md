# Production WebDAV architecture

On the Raspberry Pi, SSH administration uses `remoteadmin`. The application, backups and cron run as `pi`. The separate `madwebdav` service account runs `rclone-madobsidian.service`, serving `/mnt/usb1/madObsidian/vault` read-only on `127.0.0.1:19093`. The deployment uses existing software throughout.

On VPS2, Caddy serves `https://algol64.duckdns.org/madobsidian/` with separate madObsidian Basic Authentication and Argon2id password hashing. After authentication Caddy removes the Authorization header from the upstream request. The additional forwarding on the existing reverse SSH tunnel connects VPS2 loopback port 19094 to Pi loopback port 19093. Existing Transmission, shared WebDAV and SSH forwarding continue as configured. Media passes through VPS2 without a persistent cache.

The CORS allowlist contains `app://obsidian.md`, `http://localhost`, `https://localhost` and `capacitor://localhost`. Allowed methods are GET, HEAD, OPTIONS and PROPFIND. Allowed request headers are Authorization, Depth and Content-Type. The operator reports successful browser and Total Commander access, navigation through Cyrillic directories, and read-only enforcement.

Keep the private rclone export's existing operational exclusions alongside the cache filter:

```sh
--exclude '/.obsidian/**' --exclude '/.madobsidian-cache/**' \
--exclude '/.stfolder/**' --exclude '/.stversions/**' --exclude '/.sttrash/**' \
--exclude '/.stignore' --exclude '/.stfolder' --exclude '**/.syncthing.*' \
--exclude '**/~syncthing~*' --exclude '/objects/.incomplete-*/**' --exclude '/.git/**'
```

## Synchronization and backups

Credentials and the per-device cache limit reside in Obsidian application storage outside the vault. Vault-scoped Syncthing, Restic, rclone and importer discovery cannot reach them. The plugin creates no `.madobsidian-local/` directory. Only the media cache needs vault exclusions.

1. On **each** of Windows, Pi, VPS2 and Android, open the Syncthing vault folder's **Ignore Patterns**. Insert the exact line `/.madobsidian-cache` before any matching inclusion and save. Preserve existing rules, including large-original exclusions on Android and VPS2. Keep `.obsidian/plugins/madobsidian/data.json` synchronized. Verify a disposable cached file and `cache-index.json` stay on the creating device. [Syncthing ignore rules](https://docs.syncthing.net/users/ignoring.html)
   The Windows vault's current `.stignore` contains `/objects/.incomplete-*` and `/.madobsidian-cache/*`. The latter matches children of the cache directory. The recommended `/.madobsidian-cache` pattern ignores the root cache directory itself. The live rules on the other devices were not inspected.
2. In `/mnt/usb1/madObsidian/backup.sh`, add the argument `--exclude='/mnt/usb1/madObsidian/vault/.madobsidian-cache'` to the **existing** Restic backup invocation of the absolute vault path. Preserve the existing repository, password handling and every permanent original under `objects/` regardless of media age. Run `bash -n /mnt/usb1/madObsidian/backup.sh` and inspect the next snapshot with the existing repository credentials and `restic ls latest`. Confirm cached data is absent and representative `objects/UUID/shared/` and `objects/UUID/originals/` files are present. Older settings and backups may contain the readable WebDAV password. The operator has rotated the endpoint password and reloaded Caddy. Retain existing snapshots. [Credential rollout](DEVICE_CREDENTIALS.md) [Restic exclusions](https://restic.readthedocs.io/en/stable/040_backup.html)
3. For the private rclone vault export, keep `--exclude '/.madobsidian-cache/**'` and `--exclude '/.obsidian/**'` on the read-only service. Keep permanent archived originals in the export and the backup.
4. Markdown discovery already skips the root `.madobsidian-cache` directory in `src/madobsidian/importer.py`. No importer configuration is required. Retain the single 04:00 Europe/Moscow `daily.sh` workflow and its successful-backup prerequisite. Inspect the next dated log for the importer outcome. A successful unattended backup alone establishes only the backup step.
