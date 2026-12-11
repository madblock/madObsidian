import { test } from "node:test";
import * as assert from "node:assert/strict";
import { generateKeyPairSync, privateDecrypt, publicEncrypt } from "node:crypto";
import { DeviceCredentials, nativeRecord } from "../src/credentials";
import { defaults, DeviceSettings, loadSettings, synchronizedSettings } from "../src/preferences";
import { testConnection } from "../src/webdav";

const destination = { baseUrl: "https://example.invalid/archive/", username: "fixture" };
const password = "fixture-secret";

// An independently keyed stand-in for the Electron bridge. OS behavior is qualified separately.
export function windowsFixture() {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const safeStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (value: string) => publicEncrypt(keys.publicKey, Buffer.from(value)),
        decryptString: (value: Buffer) => privateDecrypt(keys.privateKey, value).toString(),
    };
    const disk = new Map<string, string>();
    const localStorage = {
        getItem: (key: string) => disk.get(key) ?? null,
        setItem: (key: string, value: string) => { disk.set(key, value); },
        removeItem: (key: string) => { disk.delete(key); },
    };
    const open = () => new DeviceCredentials(() => nativeRecord({ localStorage, electron: { remote: { safeStorage } } },
        "win32", "fixture"));
    return { open, disk, safeStorage, localStorage };
}

test("a fresh credential client recovers an encrypted record, replaces it and forgets it", async () => {
    const { open, disk } = windowsFixture();
    await open().replace(destination, password);
    assert.equal(disk.size, 1);
    const [cipher] = disk.values();
    assert.ok(!Buffer.from(cipher, "base64").includes(Buffer.from(password)));
    const restarted = open();
    assert.deepEqual(await restarted.login(destination), { ...destination, password });
    await restarted.replace(destination, "replacement");
    assert.equal((await open().login(destination)).password, "replacement");
    await restarted.forget();
    assert.equal(disk.size, 0);
    await assert.rejects(open().login(destination), /Re-enter/);
});

test("copied, tampered and missing-key records cannot authenticate or trigger a replacement write", async () => {
    const a = windowsFixture(), b = windowsFixture();
    await a.open().replace(destination, password);
    const [[key, encrypted]] = a.disk;
    b.disk.set(key, encrypted);
    await assert.rejects(b.open().login(destination), /Re-enter/);
    assert.equal(b.disk.get(key), encrypted);
    const changed = Buffer.from(encrypted, "base64");
    changed[changed.length - 1] ^= 1;
    a.disk.set(key, changed.toString("base64"));
    await assert.rejects(a.open().login(destination), /Re-enter/);
    a.disk.set(key, encrypted);
    a.safeStorage.decryptString = () => { throw new Error("Missing profile key"); };
    await assert.rejects(a.open().login(destination), /Re-enter/);
    assert.equal(a.disk.get(key), encrypted);
    a.safeStorage.isEncryptionAvailable = () => false;
    await assert.rejects(a.open().login(destination), /Encrypted storage is unavailable/);
    await assert.rejects(a.open().replace(destination, "new"), /Encrypted storage is unavailable/);
    assert.equal(a.disk.get(key), encrypted);
});

test("native storage failures and malformed saved data produce only fixed user messages", async () => {
    const fail = async () => { throw new Error("Authorization: " + password); };
    const credentials = new DeviceCredentials(() => ({ read: fail, write: fail, remove: fail }));
    for (const action of [credentials.login(destination), credentials.replace(destination, password), credentials.forget()]) {
        await assert.rejects(action, error => error instanceof Error && !/Authorization|fixture-secret/.test(error.message));
    }
    assert.doesNotMatch(await credentials.status(destination), /Authorization|fixture-secret/);
    const corrupt = new DeviceCredentials(() => ({ read: async () => password, write: fail, remove: fail }));
    assert.match(await corrupt.status(destination), /Re-enter/);
});

test("only the saved HTTPS directory and account can reach the connection probe", async t => {
    const credentials = windowsFixture().open();
    await credentials.replace(destination, password);
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
    for (const change of [{ baseUrl: "https://other.invalid/archive/" }, { baseUrl: "https://example.invalid:404/archive/" },
        { baseUrl: "https://example.invalid/other/" }, { username: "other" }]) {
        const prefs = { ...destination, ...change };
        await assert.rejects(async () => testConnection(await credentials.login(prefs), new AbortController().signal), /Re-enter/);
    }
    assert.equal(fetch.mock.callCount(), 0);
    const prefs = { ...destination };
    const pending = credentials.login(prefs);
    prefs.baseUrl = "https://example.invalid/other/";
    await assert.rejects(pending, /Re-enter/);
    await credentials.replace(prefs, "new");
    assert.equal((await credentials.login(prefs)).password, "new");
    await assert.rejects(credentials.login(destination), /Re-enter/);
});

test("Android uses the registered native store, rejects a web implementation, and propagates write failures", async () => {
    const data = new Map<string, string>();
    const secure = {
        async getItem(key: string) { return data.get(key) ?? null; },
        async setItem(key: string, value: string) { data.set(key, value); },
        async removeItem(key: string) { data.delete(key); },
    };
    const cap = { getPlatform: () => "android", PluginHeaders: [{ name: "SecureStorage" }], Plugins: { SecureStorage: secure } };
    const host = { Capacitor: cap, get localStorage(): Storage { throw new Error("Unexpected web storage access"); } };
    const client = new DeviceCredentials(() => nativeRecord(host, "android", "fixture"));
    await client.replace(destination, password);
    assert.equal((await client.login(destination)).password, password);
    await client.forget();
    assert.equal(data.size, 0);
    secure.setItem = async () => { throw new Error(password); };
    await assert.rejects(client.replace(destination, password), /Could not save/);
    cap.getPlatform = () => "web";
    assert.throws(() => nativeRecord(host, "android", "fixture"), /unavailable/);
    cap.getPlatform = () => "android";
    cap.PluginHeaders = [];
    assert.throws(() => nativeRecord(host, "android", "fixture"), /unavailable/);
});

test("settings load rewrites obsolete fields without reading their values and subsequent saves stay allowlisted", async () => {
    const expected = { ...destination };
    const obsolete = { ...expected, get capacityGB() { throw new Error("obsolete capacity was read"); },
        get password() { throw new Error("obsolete field was read"); }, authorization: password };
    let data: object = obsolete;
    let writes = 0;
    const plugin = { loadData: async () => data, saveData: async (clean: object) => { data = clean; writes++; } };
    const prefs = { ...defaults };
    await loadSettings(plugin, prefs);
    assert.deepEqual(prefs, expected);
    assert.deepEqual(data, expected);
    await loadSettings(plugin, prefs);
    assert.equal(writes, 1);
    const dirty = { ...prefs, capacityGB: 7, password, authorization: password, encryptionKey: password };
    assert.deepEqual(JSON.parse(JSON.stringify(synchronizedSettings(dirty))), expected);
    assert.equal(synchronizedSettings({ ...dirty, baseUrl: "https://x:fixture-secret@example.invalid" }).baseUrl, "");
});

test("capacity is per device and vault, independent of login and synchronized changes", async t => {
    const windows = windowsFixture(), phone = windowsFixture();
    const first = new DeviceSettings(windows, "fixture"), second = new DeviceSettings(phone, "fixture");
    const login = windows.open();
    await login.replace(destination, password);
    const encrypt = t.mock.method(windows.safeStorage, "encryptString");
    const decrypt = t.mock.method(windows.safeStorage, "decryptString");
    assert.equal(first.capacityGB * 1e9, 5_000_000_000);
    first.capacityGB = 12.5;
    assert.equal(second.capacityGB, 5);
    second.capacityGB = 1.25;
    assert.equal(new DeviceSettings(windows, "other-vault").capacityGB, 5);
    assert.equal(new DeviceSettings(windows, "fixture").capacityGB, 12.5);
    let shared = { ...destination, capacityGB: 99 };
    await loadSettings({ loadData: async () => shared, saveData: async clean => { shared = clean; } }, { ...defaults });
    assert.deepEqual(shared, destination);
    assert.equal(first.capacityGB, 12.5);
    assert.equal(second.capacityGB, 1.25);
    assert.equal(encrypt.mock.callCount(), 0);
    assert.equal(decrypt.mock.callCount(), 0);
    assert.equal((await login.login(destination)).password, password);
    await login.forget();
    assert.equal(first.capacityGB, 12.5);
});

test("invalid limits and failed device writes preserve the last saved capacity", t => {
    const device = windowsFixture();
    const settings = new DeviceSettings(device, "fixture");
    settings.capacityGB = 8;
    for (const invalid of [0, -1, NaN, Infinity, 1e-12, 1e9]) {
        assert.throws(() => { settings.capacityGB = invalid; }, /positive cache capacity/);
    }
    t.mock.method(device.localStorage, "setItem", () => { throw new Error("Storage unavailable"); });
    assert.throws(() => { settings.capacityGB = 12; }, /Could not save/);
    assert.equal(settings.capacityGB, 8);
});
