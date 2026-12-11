import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { transform } from "esbuild";

// The mobile host below supplies neither Node globals nor desktop modules.
const source = await readFile(new URL("../src/main.ts", import.meta.url), "utf8");
const { code } = await transform(source, { loader: "ts", format: "cjs" });
for (const scenario of ["permanent", "cached", "download", "bridge missing", "bridge rejects", "Windows associated viewer"]) {
    test(`Media opening: ${scenario}`, async () => {
        const events = [];
        const windows = scenario === "Windows associated viewer";
        class FileSystemAdapter {
            getBasePath() { return "C:\\vault"; }
            getFullPath(path) { return this.getBasePath() + "\\" + path.replaceAll("/", "\\"); }
        }
        class Modal {
            open() { events.push("fallback"); this.done(); }
        }
        const modules = {
            obsidian: {
                Platform: { isAndroidApp: !windows, isDesktopApp: windows }, FileSystemAdapter,
                Modal, MarkdownRenderChild: class {}, Plugin: class {},
                Notice: class { constructor() { events.push("notice"); } },
            },
            "./settings": { TransferDialog: class { open() {} finish() {} } },
            "./credentials": { DeviceCredentials: class { async login() { events.push("credential read"); } } },
            "./preferences": { defaults: {} },
            "./webdav": { download: async () => { events.push("GET"); return new ArrayBuffer(1); } },
            "./lookup": {}, "./availability": {}, "./render": {}, "./cache": {},
        };
        if (windows) {
            modules["fs/promises"] = { realpath: async path => path };
            modules.electron = { shell: { openPath: async path => { events.push([path]); return ""; } } };
        }
        const module = { exports: {} };
        runInNewContext(code, { module, ...(windows && { process: { platform: "win32" } }), require(name) {
            assert.ok(name in modules, `Unexpected host dependency ${name}`);
            return modules[name];
        } });
        const plugin = new module.exports.default();
        plugin.deviceSettings = { capacityGB: 1.25 };
        const id = "ad645da2-f1dc-4adf-885d-1172759aaa23";
        const name = scenario === "cached" ? "Кот [42]%# +.mp4" : "Кот [42]%# +.jpg";
        const cachePath = `.madobsidian-cache/${id}/${name}`;
        const localPath = scenario === "download" ? null :
            scenario === "permanent" ? `objects/${id}/originals/${name}` : cachePath;
        const adapter = scenario === "bridge missing" ? {} : { async open(...args) {
            events.push(args);
            if (scenario === "bridge rejects") throw new Error("No handler");
        } };
        plugin.app = { vault: { adapter: windows ? new FileSystemAdapter() : adapter } };
        plugin.availability = { lookup: async () => ({ name, localPath, cachePath, size: 1 }) };
        plugin.cache = {
            activate: (request, work) => work(request, new AbortController()),
            touch: async () => { events.push("touch"); },
            publish: async (_object, _bytes, limit) => { assert.equal(limit, 1_250_000_000); events.push("publish"); },
        };
        await plugin.openOriginal(id);
        if (windows) {
            assert.deepEqual(events, ["touch", "notice", [new FileSystemAdapter().getFullPath(cachePath)]]);
            return;
        }
        const expected = scenario === "download" ? ["credential read", "GET", "publish"] :
            scenario === "permanent" ? [] : ["touch"];
        if (scenario !== "bridge missing") expected.push([localPath ?? cachePath]);
        if (scenario.startsWith("bridge")) expected.push("notice", "fallback");
        assert.deepEqual(events, expected);
    });
}
