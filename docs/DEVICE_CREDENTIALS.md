# Task 010F · Device-local WebDAV password

## Set up each device

Update the plugin on every device before editing settings. Let the candidate distributables sync, then restart Obsidian. On load and on an external settings change, the plugin rebuilds its settings from three fields: `baseUrl`, `username` and `capacityGB`. It discards obsolete fields without reading their values. Every settings save uses the same allowlist. Let the sanitized `data.json` synchronize to all peers. An older running plugin can write the plaintext field again.

In **Settings → madObsidian**, confirm the HTTPS directory and username. Enter the password in the empty masked field, choose **Save password**, then **Test connection**. Repeat on each device. To replace it, enter the new password and save. **Forget password** removes the local login for this vault. A site, port, directory or account change requires a matching local login. The plugin keeps one record per vault. Replacing it supersedes the previous account.

Earlier copies may remain on other devices, in Syncthing history or in Restic snapshots. After physical qualification and settings convergence, rotate the WebDAV password at the active authentication service, then save the replacement on each device. For the Caddy endpoint, confirm which component verifies Basic authentication. The recorded deployment forwards it to the dedicated rclone service. Verify the old password is rejected and the new one succeeds. Retain historical backups.

## Runtime investigation and storage

| Runtime inspected | Available path and selected behavior |
| --- | --- |
| Installed Windows Obsidian 1.15.1 | The installed `obsidian.asar` renderer uses `window.electron.remote.safeStorage`. The plugin checks `isEncryptionAvailable() === true`, encrypts the complete account record with `encryptString` and decrypts with `decryptString`. It stores Base64 ciphertext under `madobsidian-webdav-<appId>` in the renderer's localStorage, in the Obsidian user profile (normally `%APPDATA%\obsidian`). Chromium/Electron manages the DPAPI-protected encryption key under the Windows user context. The installed bridge also worked in the isolated process-restart check. [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) |
| Official Android Obsidian 1.15.1 APK | `assets/capacitor.plugins.json` registers `com.aparajita.capacitor.securestorage.SecureStorage`. The bundled renderer registers the native Android wrapper and exposes `getItem`, `setItem` and `removeItem` via `Capacitor.Plugins.SecureStorage`. The candidate requires the Android runtime and the native plugin header. The APK contains the native methods, `AndroidKeyStore`, `AES/GCM/NoPadding` and `WSSecureStorageSharedPreferences`. The native implementation stores ciphertext and its IV in app-private SharedPreferences and manages an AES key under the prefixed item alias in Android Keystore. The cipher supplies the encryption IV and verifies the GCM tag on read. Physical handset execution is pending. [Inspected APK](https://github.com/obsidianmd/obsidian-releases/releases/tag/v1.15.1) · [Native implementation](https://github.com/aparajita/capacitor-secure-storage/blob/main/android/src/main/java/com/aparajita/capacitor/securestorage/SecureStorage.java) |

APK SHA-256 was `577cd2e1289c00a6c11b230b7bc562029a116382cb2b9dea2a24b5bb7495836e`. Both operating systems supply the keys. The vault identifier namespaces the record and plays no role in key generation. The plugin needs no salt, new package, filesystem exclusion or media-cache entry.

Obsidian also exposes `app.secretStorage`. In 1.15.1 the Windows adapter can save an unencrypted string when encryption is unavailable, and the public setter returns before the underlying save completes. The selected bridges let the plugin require native encryption and verify a saved record by reading it back. A shared Web Crypto alternative could store an AES-GCM ciphertext and a structured-cloned, non-exportable CryptoKey in the application's IndexedDB. That design would rely on browser profile protection. The inspected runtimes already supply OS-backed storage. [Obsidian secret storage](https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Plugins/Guides/Store%20secrets.md)

## Security boundary

A vault copy contains only public connection settings. Copying an individual native ciphertext record to a fresh independent device leaves the recipient without the required key. The encrypted content includes the canonical HTTPS directory and exact username. Each authenticated request uses a snapshot of the account that decrypted successfully. Fetch rejects redirects. Permanent and cached opens use local paths and can proceed with the device credential missing or unreadable.

Obsidian must briefly recover the password in memory to authenticate. Code controlling Obsidian, an installed malicious plugin or an attacker controlling the signed-in device can use the credential. Windows DPAPI protection depends on the user and profile key material. Full profile or operating-system backup and recovery have a broader scope than copying a ciphertext record. Android Keystore hardware backing varies by device and has not been measured here. Clearing the media cache preserves credentials. Resetting application data, losing access to the OS key or reinstalling can require re-entry.

An unreadable, corrupt or mismatched record prompts for re-entry. Reading it never creates a key or writes a replacement record in plugin code. Only an explicit save supplies a replacement password. If native encryption is unavailable, remote authentication stays unavailable. Report the platform and redacted message before considering a user-approved session-only mode.

## Physical qualification before release

1. Record Obsidian and OS versions on both devices, plus Android System WebView version. Let the two candidate plugin files synchronize. Fully quit Windows Obsidian, including any tray instance. Force-stop Android Obsidian in system App info. Start both. Confirm the normal URL, username and cache size. Check that the password field is empty and the status requests entry on each device.
2. Save the password on Windows only and test the connection. Let Syncthing converge. On Android, **Test connection** should still request local entry. Open an existing permanent or cached item before entering a password. Save the password on Android and test. Record success or the redacted notice only.
3. Fully quit **all** Windows Obsidian processes and relaunch. On Android, **Force stop** the app and reopen it. On each device the field should still be blank, status should say configured, and **Test connection** should succeed without typing. Exercise a cache miss and automatic external opening with a qualification fixture. The Android chooser should open as before.
4. In a disposable qualification vault, change the username, HTTPS directory and host individually. Test should request local entry before any network call. Use a fixture password for replacement and forgetting. Verify forgetting on one device leaves the other configured. Open a permanent original and a cache hit offline after forgetting. With the fixture password saved again, clear the **disposable** media cache and retest authentication.
5. To verify synchronization without revealing any values, inspect only the property names of the sanitized settings, for example on Windows with the command below after the plugin has run. Expect exactly the three names listed above. Record versions, restart method, results and any failure stage. Keep password fields, request headers, native store dumps and real ciphertext out of the report.

```powershell
((Get-Content -Raw -LiteralPath 'H:\madObsidian\vault\.obsidian\plugins\madobsidian\data.json' | ConvertFrom-Json).PSObject.Properties).Name
```
