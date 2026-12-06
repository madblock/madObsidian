import { test } from "node:test";
import * as assert from "node:assert/strict";
import { originalPath, parseOriginalUri, parseUuid } from "../src/lookup";

const id = "ad645da2-f1dc-4adf-885d-1172759aaa23";
const name = "Кот #1.jpg";
function metadata(path: string, filename = name) {
    return JSON.stringify({ id, original_filename: filename, original_path: path });
}

test("UUID input accepts canonical groups and normalizes case", () => {
    assert.equal(parseUuid(" " + id.toUpperCase() + " "), id);
    for (const bad of ["", "../" + id, id.replace("-", ""), "g" + id.slice(1)]) {
        assert.throws(() => parseUuid(bad));
    }
});

test("both original URI forms identify the same object", () => {
    for (const uri of ["madobsidian://" + id, "obsidian://madobsidian?id=" + id]) {
        assert.equal(parseOriginalUri(uri), id);
        assert.equal(parseOriginalUri(uri + "/x"), null);
    }
    assert.equal(parseOriginalUri("https://" + id), null);
});

test("metadata preserves the recorded class and Unicode leaf", () => {
    for (const dir of ["originals", "shared"]) {
        const path = dir + "/" + name;
        assert.equal(originalPath(metadata(path), id), path);
    }
    for (const raw of ["null", "{}", "{", metadata("shared/" + name).replace(id, "other")]) {
        assert.throws(() => originalPath(raw, id));
    }
});

test("rejects escaping, absolute, mismatched and nonportable paths", () => {
    for (const bad of ["../x", "..", "x/y", "x\\y", "C:x", "a. ", "CON.txt", "a.jpg:stream"]) {
        assert.throws(() => originalPath(metadata("shared/" + bad, bad), id));
    }
    for (const path of ["../" + name, "/" + name, "originals/other", "shared/../" + name]) {
        assert.throws(() => originalPath(metadata(path), id));
    }
});
