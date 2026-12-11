# Private WebDAV rollout

The operator configures the Pi, reverse tunnel, Caddy, Syncthing and Restic. SSH administration uses `remoteadmin`. Run the app, backup and cron workflow as `pi`. Ordinary candidate runtime checks can use the main vault. Use isolated fixtures for destructive checks.

## Vault export and credentials

Give the vault its own loopback rclone listener, password file and tunnel mapping. Leave the shared movie/book WebDAV service on its existing listener with its own credentials. The deployed service uses loopback ports 19093 on the Pi and 19094 on VPS2. Keep password files outside both exports. With an htpasswd utility already available, create a **new** dedicated bcrypt file as the service user; the command prompts for the password.

```sh
umask 077
mkdir -p /home/pi/.config/madobsidian
test ! -e /home/pi/.config/madobsidian/webdav.htpasswd &&
  htpasswd -cB /home/pi/.config/madobsidian/webdav.htpasswd madobsidian
```

Add the following invocation to the operator-managed rclone service as `pi`. The base URL keeps collection paths consistent for ordinary WebDAV clients. Keep symlink following disabled. Bind to loopback inside the existing secure tunnel.

```sh
rclone serve webdav /mnt/usb1/madObsidian/vault \
  --addr 127.0.0.1:19093 --baseurl /madobsidian --read-only \
  --htpasswd /home/pi/.config/madobsidian/webdav.htpasswd \
  --exclude '/.obsidian/**' --exclude '/.madobsidian-cache/**' \
  --exclude '/.stfolder/**' --exclude '/.stversions/**' --exclude '/.sttrash/**' \
  --exclude '/.stignore' --exclude '/.stfolder' --exclude '**/.syncthing.*' \
  --exclude '**/~syncthing~*' --exclude '/objects/.incomplete-*/**' --exclude '/.git/**'
```

Add `-R 127.0.0.1:19094:127.0.0.1:19093` to the existing Pi-to-VPS2 SSH tunnel using its existing identity. In the existing DuckDNS HTTPS site, route `/madobsidian/*` to that tunnel port with the path and Authorization header intact. Scope any shared-library authentication and handlers to their own route. The dedicated rclone backend authenticates every vault read. Keep upstream and HTTP logs free of credentials. [rclone WebDAV](https://rclone.org/commands/rclone_serve_webdav/) · [rclone filters](https://rclone.org/filtering/)

Browser Fetch needs cross-origin access. Read `location.origin` in the qualification runtime or inspect the preflight Origin locally. Put only the actual origins in the Caddy allowlist. The example lists the four origins in the reported deployment. Include CORS headers on authentication errors so the plugin can distinguish denied credentials. Never reflect an arbitrary Origin. OPTIONS preflight carries no password or vault contents.

```caddyfile
handle /madobsidian/* {
    @client {
        header Origin app://obsidian.md
        header Origin http://localhost
        header Origin https://localhost
        header Origin capacitor://localhost
    }
    header @client Access-Control-Allow-Origin "{http.request.header.Origin}"
    header +Vary Origin
    @preflight {
        method OPTIONS
        header Origin app://obsidian.md
        header Origin http://localhost
        header Origin https://localhost
        header Origin capacitor://localhost
        header Access-Control-Request-Method *
    }
    handle @preflight {
        header Access-Control-Allow-Methods "GET, HEAD, OPTIONS, PROPFIND"
        header Access-Control-Allow-Headers "Authorization, Depth, Content-Type"
        respond 204
    }
    handle {
        reverse_proxy 127.0.0.1:19094
    }
}
```

Using an ordinary WebDAV client, confirm the dedicated account can list and read notes, Incoming and archived objects. Verify that shared-library and anonymous credentials are denied, writes are denied, and a direct request for a known excluded file such as `.obsidian/app.json` is denied or missing. Check both direct access and directory listings. Confirm the shared library cannot reach the vault via a parent export. Keep the route private until these checks pass. Use the trailing slash in the plugin URL. Authenticated requests reject redirects.

## Synchronization and backups

Credentials and the per-device cache limit reside in Obsidian application storage outside the vault. Vault-scoped Syncthing, Restic, rclone and importer discovery cannot reach them. The plugin creates no `.madobsidian-local/` directory. Only the media cache needs vault exclusions.

1. On **each** of Windows, Pi, VPS2 and Android, open the Syncthing vault folder's **Ignore Patterns**. Insert the exact line `/.madobsidian-cache` before any matching inclusion and save. Preserve existing rules, including large-original exclusions on Android and VPS2. Keep `.obsidian/plugins/madobsidian/data.json` synchronized. Verify a disposable cached file and `cache-index.json` stay on the creating device. [Syncthing ignore rules](https://docs.syncthing.net/users/ignoring.html)
   The Windows vault's current `.stignore` contains `/objects/.incomplete-*` and `/.madobsidian-cache/*`. The latter matches children of the cache directory. The recommended `/.madobsidian-cache` pattern ignores the root cache directory itself. The live rules on the other devices were not inspected.
2. In `/mnt/usb1/madObsidian/backup.sh`, add the argument `--exclude='/mnt/usb1/madObsidian/vault/.madobsidian-cache'` to the **existing** Restic backup invocation of the absolute vault path. Preserve the existing repository, password handling and every permanent original. Run `bash -n /mnt/usb1/madObsidian/backup.sh` and inspect the next snapshot with the existing repository credentials and `restic ls latest`. Confirm cached data is absent and representative `objects/UUID/shared/` and `objects/UUID/originals/` files are present. Older settings and backups may contain the readable WebDAV password. The operator has rotated the endpoint password and reloaded Caddy. Retain existing snapshots. [Credential rollout](DEVICE_CREDENTIALS.md) [Restic exclusions](https://restic.readthedocs.io/en/stable/040_backup.html)
3. For the private rclone vault export, keep `--exclude '/.madobsidian-cache/**'` and `--exclude '/.obsidian/**'` as in the service example above. Keep permanent archived originals in the export and the backup.
4. Markdown discovery already skips the root `.madobsidian-cache` directory in `src/madobsidian/importer.py`. No importer configuration is required. Retain the single 04:00 Europe/Moscow `daily.sh` workflow and its successful-backup prerequisite. Inspect the next dated log for the importer outcome. A successful unattended backup alone establishes only the backup step.
