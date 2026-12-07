import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { defineLanguageFacet, Language } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { parser } from "@lezer/markdown";
import { linkedId, locateOriginal, originalMetadata, parseUuid } from "../src/lookup";
import { downloadTestFile, testEndpoint, verifyBytes } from "../src/cache-test";
import { Availability } from "../src/availability";
import { linkDecorations } from "../src/render";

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

test("Live Preview replaces complete native links independently of their captions and exposes selected source", () => {
    const uri = "obsidian://madobsidian?id=" + id;
    const links = ["original", "Open original video", "**Open original image**", "caption with \\[brackets\\]"]
        .map(caption => `[${caption}](${uri})`);
    const doc = [
        "Header", links.join(" then "), `[original](https://example.invalid) [other](obsidian://open?file=note)`,
        `![image](${uri})`, "`" + links[0] + "`", "```md", links[1], "```",
    ].join("\n");
    const language = new Language(defineLanguageFacet(), parser);
    const state = EditorState.create({ doc, extensions: [language] });
    const availability = new Availability(fixture().adapter);
    const ranges = (state: EditorState) => {
        const replaced: string[] = [];
        const visibleRanges = [{ from: 0, to: state.doc.length }];
        for (const cursor = linkDecorations({ state, visibleRanges }, availability).iter(); cursor.value; cursor.next()) {
            replaced.push(state.doc.sliceString(cursor.from, cursor.to));
            assert.ok(cursor.value.spec.widget);
        }
        return replaced;
    };
    assert.deepEqual(ranges(state), links);
    const editing = state.update({ selection: { anchor: doc.indexOf(links[1]) + 3 } }).state;
    assert.deepEqual(ranges(editing), [links[0], links[2], links[3]]);
    assert.deepEqual(ranges(editing.update({ selection: { anchor: 0 } }).state), links);
    assert.equal(editing.doc.toString(), doc);
});

test("disk changes refresh both displayed captions; activation rechecks the recorded files", async t => {
    const root = await fs.mkdtemp(join("build", "availability-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const disk = {
        read: (path: string) => fs.readFile(join(root, path), "utf8"),
        stat: async (path: string) => {
            const info = await fs.stat(join(root, path)).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== "ENOENT") throw error;
                return null;
            });
            return info && { type: info.isFile() ? "file" as const : "folder" as const, size: info.size, ctime: info.ctimeMs, mtime: info.mtimeMs };
        },
    };
    const objectDir = join(root, "objects", id);
    await fs.mkdir(join(objectDir, "previews"), { recursive: true });
    await fs.writeFile(join(objectDir, "previews", "preview.webp"), "preview");
    await fs.mkdir(join(root, paths.permanentPath), { recursive: true }); // A directory cannot be opened as an original.
    await fs.writeFile(join(root, metadataPath), recorded);
    const availability = new Availability(disk);
    const captions = ["", ""];
    const stop = captions.map((_, i) => availability.watch(id, label => captions[i] = label));
    const check = async (label: string, path: string | null) => {
        assert.equal((await availability.lookup(id)).localPath, path);
        assert.deepEqual(captions, [label, label]);
    };
    await check("Download original", null);
    await fs.rmdir(join(root, paths.permanentPath));
    await fs.writeFile(join(root, paths.permanentPath), "abc");
    await check("Open original", paths.permanentPath);
    await fs.unlink(join(root, paths.permanentPath));
    await check("Download original", null); // No vault notification before activation.
    await fs.mkdir(join(root, ".madobsidian-cache", id), { recursive: true });
    await fs.writeFile(join(root, paths.cachePath), "abc");
    await check("Open original", paths.cachePath);
    await fs.writeFile(join(root, metadataPath), "{");
    await assert.rejects(availability.lookup(id), /invalid JSON/);
    assert.deepEqual(captions, ["Original unavailable", "Original unavailable"]);
    await fs.unlink(join(root, metadataPath));
    await assert.rejects(availability.lookup(id), /Missing metadata/);
    assert.deepEqual(captions, ["Original unavailable", "Original unavailable"]);
    for (const unsubscribe of stop) unsubscribe();
});

test("refocus after external deletion supersedes an older in-flight available result", async () => {
    const { adapter, files } = fixture();
    files.set(paths.permanentPath, 3);
    const stat = adapter.stat;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>(resolve => release = resolve);
    const firstCheck = new Promise<void>(resolve => started = resolve);
    adapter.stat = async path => {
        const result = await stat(path);
        if (path === paths.permanentPath && result) {
            started();
            await gate;
        }
        return result;
    };
    const labels: string[] = [];
    const availability = new Availability(adapter);
    const stop = availability.watch(id, label => labels.push(label));
    await firstCheck;
    files.delete(paths.permanentPath);
    availability.refreshDisplayed();
    await new Promise(resolve => setImmediate(resolve));
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(labels, ["Download original"]);
    stop();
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
