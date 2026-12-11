import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";

const edge = join(process.env["ProgramFiles(x86)"] ?? "", "Microsoft/Edge/Application/msedge.exe");
const requiresEdge = { skip: !existsSync(edge) && "requires the Windows Edge installation" };

async function openPage(dir, url) {
    const { stdout } = await promisify(execFile)(edge, [
        "--headless", "--no-first-run", "--disable-background-networking", "--disable-sync", "--disable-extensions",
        "--disable-gpu", "--disable-component-update", "--user-data-dir=" + join(dir, "profile"),
        "--dump-dom", "--virtual-time-budget=5000", url,
    ], { windowsHide: true, timeout: 60000 });
    return stdout.match(/<output>(.*?)<\/output>/s)?.[1];
}

async function fixture(t) {
    const dir = await mkdtemp(resolve("build", "browser-"));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
    const page = join(dir, "test.html");
    await writeFile(page, '<!doctype html><meta charset="utf-8"><main></main><output>pending</output><script src="test.js"></script>');
    return { dir, url: pathToFileURL(page).href };
}

test("one icon and one dispatch per Live Preview click across remounts", requiresEdge, async t => {
    const { dir, url } = await fixture(t);
    await build({ entryPoints: ["tests/link-rendering.ts"], bundle: true, outfile: join(dir, "test.js") });
    assert.equal(await openPage(dir, url), "passed");
});

test("device capacity survives a full browser process restart in the same profile", requiresEdge, async t => {
    const { dir, url } = await fixture(t);
    await build({ stdin: { resolveDir: resolve("."), contents: `
        import { DeviceSettings } from "./src/preferences";
        const settings = new DeviceSettings(window, "fixture");
        document.querySelector("output").textContent = String(settings.capacityGB);
        if (location.hash === "#save") settings.capacityGB = 7.5;
    ` }, bundle: true, outfile: join(dir, "test.js") });
    assert.equal(await openPage(dir, url + "#save"), "5");
    assert.equal(await openPage(dir, url), "7.5");
});
