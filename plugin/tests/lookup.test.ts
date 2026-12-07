import { test } from "node:test";
import * as assert from "node:assert/strict";
import { linkedId, locateOriginal, originalMetadata, parseUuid } from "../src/lookup";
import { downloadTestFile, testEndpoint, verifyBytes } from "../src/cache-test";
import { Availability } from "../src/availability";

const id = "ad645da2-f1dc-4adf-885d-1172759aaa23";
const name = "Кот #1.jpg";
function metadata(path: string, filename = name) {
    return JSON.stringify({ id, original_filename: filename, original_path: path, size_bytes: 3,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" });
}

test("UUID input accepts canonical groups and normalizes case", () => {
    assert.equal(parseUuid(" " + id.toUpperCase() + " "), id);
    for (const bad of ["", "../" + id, id.replace("-", ""), "g" + id.slice(1)]) {
        assert.throws(() => parseUuid(bad));
    }
});

test("only complete native original destinations get availability labels", () => {
    const uri = "obsidian://madobsidian?id=" + id;
    assert.equal(linkedId(uri), id);
    for (const other of [uri + "/x", uri.slice(0, -1), "https://" + id, uri + "&other=1"]) {
        assert.equal(linkedId(other), null);
    }
});

test("metadata preserves the recorded class and Unicode leaf", () => {
    for (const dir of ["originals", "shared"]) {
        const path = dir + "/" + name;
        assert.equal(originalMetadata(metadata(path), id).permanentPath, `objects/${id}/${path}`);
    }
    for (const raw of ["null", "{}", "{", metadata("shared/" + name).replace(id, "other")]) {
        assert.throws(() => originalMetadata(raw, id));
    }
});

test("rejects escaping, absolute, mismatched and nonportable paths", () => {
    for (const bad of ["../x", "..", "x/y", "x\\y", "C:x", "a. ", "CON.txt", "a.jpg:stream"]) {
        assert.throws(() => originalMetadata(metadata("shared/" + bad, bad), id));
    }
    for (const path of ["../" + name, "/" + name, "originals/other", "shared/../" + name]) {
        assert.throws(() => originalMetadata(metadata(path), id));
    }
});

const metadataPath = `objects/${id}/metadata.json`;
const recorded = metadata("originals/" + name);
const paths = originalMetadata(recorded, id);
const bytes = new TextEncoder().encode("abc").buffer;

function fixture() {
    const files = new Map<string, number>([[metadataPath, recorded.length]]);
    const dirs = new Set<string>();
    const adapter = {
        read: async () => recorded,
        stat: async (path: string) => files.has(path) ?
            { type: "file" as const, size: files.get(path)!, ctime: 0, mtime: 0 } : null,
        exists: async (path: string) => dirs.has(path) || files.has(path),
        mkdir: async (path: string) => { dirs.add(path); },
        writeBinary: async (path: string, data: ArrayBuffer) => { files.set(path, data.byteLength); },
        remove: async (path: string) => { files.delete(path); },
        rename: async (from: string, to: string) => {
            files.set(to, files.get(from)!);
            files.delete(from);
        },
    };
    return { adapter, files, dirs };
}

test("lookup prefers permanent, then cache, requires authoritative metadata", async () => {
    const { adapter, files } = fixture();
    const lookup = () => locateOriginal(adapter, id);
    assert.equal((await lookup()).localPath, null);
    files.set(paths.cachePath, 3);
    assert.equal((await lookup()).localPath, paths.cachePath);
    files.set(paths.permanentPath, 3);
    assert.equal((await lookup()).localPath, paths.permanentPath);
    adapter.read = async () => recorded.replace('"size_bytes":3', '"size_bytes":-1');
    await assert.rejects(lookup, /size_bytes/);
    files.delete(metadataPath);
    await assert.rejects(lookup, /Missing metadata/);
});

test("mounted links refresh on object changes and unsubscribe on removal", async () => {
    const { adapter, files } = fixture();
    const availability = new Availability(adapter);
    const labels: string[] = [];
    const settled = () => new Promise(resolve => setImmediate(resolve));
    const stop = availability.watch(id, label => labels.push(label));
    await settled();
    availability.changed("some-note.md");
    availability.changed(`objects/${id}/previews/preview.mp4`);
    files.set(paths.cachePath, 3);
    availability.changed(paths.cachePath);
    await settled();
    files.delete(metadataPath);
    availability.changed(metadataPath);
    await settled();
    stop();
    availability.refreshDisplayed();
    await settled();
    assert.deepEqual(labels, ["Download original", "Open original", "Original unavailable"]);
});

const endpoint = "https://example.invalid/fixture";
const good = async () => ({ status: 200, arrayBuffer: bytes });

test("explicit HTTPS fixture is verified, staged and published to the hidden cache", async () => {
    const { adapter, files, dirs } = fixture();
    const object = await locateOriginal(adapter, id);
    await downloadTestFile(adapter, object, endpoint, async url => {
        assert.equal(url, endpoint);
        return good();
    });
    assert.ok(dirs.has(".madobsidian-cache"));
    assert.ok(dirs.has(`.madobsidian-cache/${id}`));
    assert.deepEqual([...files.keys()], [metadataPath, paths.cachePath]);
    assert.equal((await locateOriginal(adapter, id)).localPath, paths.cachePath);
    await assert.rejects(downloadTestFile(adapter, await locateOriginal(adapter, id), endpoint, good), /local original/);
    for (const url of ["http://example.invalid", "relative", "https://user:pass@example.invalid"]) {
        assert.throws(() => testEndpoint(url));
    }
});

test("wrong response, bytes or partial write never publish an original", async () => {
    const { adapter, files } = fixture();
    const object = await locateOriginal(adapter, id);
    await assert.rejects(downloadTestFile(adapter, object, endpoint,
        async () => ({ status: 404, arrayBuffer: bytes })), /404/);
    await assert.rejects(verifyBytes(new ArrayBuffer(1), object), /Byte count/);
    await assert.rejects(downloadTestFile(adapter, object, endpoint,
        async () => ({ status: 200, arrayBuffer: new ArrayBuffer(3) })), /SHA-256/);
    adapter.writeBinary = async path => {
        files.set(path, 1);
        throw new Error("disk full");
    };
    await assert.rejects(downloadTestFile(adapter, object, endpoint, good), /disk full/);
    assert.deepEqual([...files.keys()], [metadataPath]);
});
