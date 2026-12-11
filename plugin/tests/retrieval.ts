import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { Cache } from "../src/cache";
import { cacheRoot, originalMetadata } from "../src/lookup";
import { defaults, DeviceSettings } from "../src/preferences";
import { windowsFixture } from "./credentials";
import { baseUrl, download, originalUrl, testConnection } from "../src/webdav";

function object(n = 1, size = 3) {
    const id = "ad645da2-f1dc-4adf-885d-" + String(n).padStart(12, "0");
    const name = "Кот [42]%# +.mp4";
    return { ...originalMetadata(JSON.stringify({ id, original_filename: name, original_path: "originals/" + name,
        size_bytes: size, sha256: "0".repeat(64) }), id), id, localPath: null };
}
const prefs = { ...defaults, baseUrl: "https://example.invalid/vault", password: "fixture-password" };

test("validated WebDAV base and literal archive segments", () => {
    const obj = object();
    assert.equal(originalUrl(prefs.baseUrl, obj), prefs.baseUrl + "/objects/" + obj.id +
        "/originals/%D0%9A%D0%BE%D1%82%20%5B42%5D%25%23%20%2B.mp4");
    for (const base of ["http://example.invalid", "https://user:fixture-password@example.invalid/", "bad", prefs.baseUrl + "?secret"]) {
        assert.throws(() => baseUrl(base), e => e instanceof Error && !e.message.includes("fixture-password"));
    }
});

test("GET counts chunks, rejects redirects and stops on cancellation or wrong length", async t => {
    const controller = new AbortController();
    const counts: number[] = [];
    t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
        assert.equal(init.redirect, "error");
        assert.equal(init.signal, controller.signal);
        assert.equal((init.headers as Record<string, string>).Authorization, "Basic " + btoa("madobsidian:fixture-password"));
        return new Response(new ReadableStream({ start(c) {
            c.enqueue(new Uint8Array([9])); c.enqueue(new Uint8Array([8, 7])); c.close();
        } }));
    });
    const run = (size: number, progress = (n: number) => counts.push(n)) => download(prefs, object(1, size), controller.signal, progress);
    assert.deepEqual([...new Uint8Array(await run(3))], [9, 8, 7]);
    assert.deepEqual(counts, [1, 3]);
    await assert.rejects(run(4), /size/);
    await assert.rejects(run(2), /size/);
    await assert.rejects(run(3, () => { controller.abort(); return 0; }));
});

test("connection errors distinguish auth, status and transport and redact secrets", async t => {
    const mock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
    const probe = () => testConnection(prefs, new AbortController().signal);
    await assert.rejects(probe(), /credentials/);
    mock.mock.mockImplementation(async () => new Response(null, { status: 502 }));
    await assert.rejects(probe(), /HTTP 502/);
    mock.mock.mockImplementation(async () => { throw new Error("Authorization: fixture-password"); });
    await assert.rejects(probe(), e => e instanceof Error && /unreachable/.test(e.message) && !/Authorization|fixture-password/.test(e.message));
});

async function fixture(t: { after(f: () => Promise<void>): void }) {
    const root = await fs.mkdtemp(join("build", "cache-"));
    t.after(() => fs.rm(root, { force: true, recursive: true }));
    const file = (p: string) => join(root, p);
    const disk = {
        exists: async (p: string) => fs.access(file(p)).then(() => true, () => false),
        stat: async (p: string) => {
            const s = await fs.stat(file(p)).catch(() => null);
            return s && { type: s.isDirectory() ? "folder" as const : "file" as const, size: s.size, ctime: s.ctimeMs, mtime: s.mtimeMs };
        },
        list: async (p: string) => {
            const entries = await fs.readdir(file(p), { withFileTypes: true });
            return { files: entries.filter(e => e.isFile()).map(e => p + "/" + e.name),
                folders: entries.filter(e => e.isDirectory()).map(e => p + "/" + e.name) };
        },
        read: (p: string) => fs.readFile(file(p), "utf8"),
        write: (p: string, data: string) => fs.writeFile(file(p), data),
        mkdir: (p: string) => fs.mkdir(file(p)),
        remove: (p: string) => fs.unlink(file(p)),
        rmdir: (p: string) => fs.rmdir(file(p)),
        rename: (a: string, b: string) => fs.rename(file(a), file(b)),
        writeBinary: (p: string, data: ArrayBuffer) => fs.writeFile(file(p), new Uint8Array(data)),
    };
    const changes: string[] = [];
    const cache = new Cache(disk, id => changes.push(id));
    const publish = (n: number, limit = 6, size = 3) => cache.publish(object(n, size), new ArrayBuffer(size), limit, new AbortController().signal);
    return { disk, cache, changes, publish, root };
}

test("LRU, oversized entries, single removal and clear preserve the permanent tree", async t => {
    const { cache, publish, root, changes } = await fixture(t);
    const permanent = join(root, object().permanentPath);
    await fs.mkdir(join(permanent, ".."), { recursive: true });
    await fs.writeFile(permanent, "abc");
    let time = 10;
    t.mock.method(Date, "now", () => ++time);
    await publish(1); await publish(2); await cache.touch(object(1)); await publish(3);
    assert.deepEqual((await cache.list()).map(e => e.id), [object(1).id, object(3).id]);
    await publish(4, 6, 8);
    assert.deepEqual((await cache.list()).map(e => e.size), [8]);
    await publish(5); await publish(6);
    await cache.remove(object(5).id, object(5).name);
    assert.deepEqual((await cache.list()).map(e => e.id), [object(6).id]);
    await cache.remove();
    assert.deepEqual(await cache.list(), []);
    assert.ok(changes.includes(object(6).id));
    assert.equal(await fs.readFile(permanent, "utf8"), "abc");
});

test("clearing the media cache preserves the device capacity and login, and forgetting the login preserves cached media", async t => {
    const { cache, publish } = await fixture(t);
    const device = windowsFixture();
    const { open } = device;
    const settings = new DeviceSettings(device, "fixture");
    settings.capacityGB = 2.5;
    await open().replace(prefs, prefs.password);
    await publish(1);
    await cache.remove();
    assert.deepEqual(await cache.list(), []);
    assert.equal(settings.capacityGB, 2.5);
    assert.equal((await open().login(prefs)).password, prefs.password);
    await publish(2);
    await open().forget();
    assert.deepEqual((await cache.list()).map(entry => entry.id), [object(2).id]);
});

test("failed stage and cancellation never publish a partial file", async t => {
    const { cache, disk } = await fixture(t);
    const obj = object();
    const controller = new AbortController();
    const write = disk.writeBinary;
    disk.writeBinary = async (path, data) => { await write(path, data); throw new Error("disk full"); };
    const publish = () => cache.publish(obj, new ArrayBuffer(3), 9, controller.signal);
    await assert.rejects(publish(), /disk full/);
    disk.writeBinary = async (path, data) => { await write(path, data); controller.abort(); };
    await assert.rejects(publish());
    assert.equal(await disk.exists(obj.cachePath), false);
    assert.deepEqual((await disk.list(cacheRoot)).files, []);
    assert.deepEqual(await cache.list(), []);
});

test("concurrent activation opens once and active entries survive eviction and clear", async t => {
    const { cache, publish } = await fixture(t);
    await publish(1);
    let opens = 0;
    let finish!: () => void;
    const wait = new Promise<void>(resolve => finish = resolve);
    const activate = () => cache.activate(object().id, async () => { opens++; await wait; });
    const first = activate();
    await activate();
    await assert.rejects(cache.remove(), /active/);
    await assert.rejects(publish(2, 3), /in use/);
    finish(); await first;
    assert.equal(opens, 1);
    await publish(2, 3);
});

test("a failed final rename or index write leaves no completed entry", async t => {
    const { cache, disk, publish } = await fixture(t);
    const rename = disk.rename;
    disk.rename = async (from, to) => { await rename(from, to); throw new Error("rename failed"); };
    await assert.rejects(publish(1), /rename failed/);
    disk.rename = rename;
    disk.write = async () => { throw new Error("index write failed"); };
    await assert.rejects(publish(1), /index write failed/);
    assert.equal(await disk.exists(object().cachePath), false);
    assert.deepEqual(await cache.list(), []);
    assert.equal(await disk.exists(cacheRoot + "/" + object().id + ".part"), false);
});

test("cache rebuild ignores index paths, recovers timestamps and clears abandoned stages", async t => {
    const { disk, publish } = await fixture(t);
    await publish(1);
    const index = cacheRoot + "/cache-index.json";
    const part = cacheRoot + "/" + object(2).id + ".part";
    for (const raw of ["{", '{"objects/outside":42}', "null"]) {
        await disk.write(index, raw);
        await disk.write(part, "incomplete");
        const recovered = new Cache(disk, () => {});
        const entries = await recovered.list();
        assert.equal(entries.length, 1);
        assert.equal(entries[0].size, 3);
        assert.equal(await disk.exists(part), false);
    }
    await disk.remove(index);
    assert.equal((await new Cache(disk, () => {}).list())[0].id, object().id);
});
