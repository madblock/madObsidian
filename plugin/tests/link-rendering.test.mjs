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

test("one icon and one dispatch per Live Preview click across remounts", {
    skip: !existsSync(edge) && "requires the Windows Edge installation",
}, async t => {
    const dir = await mkdtemp(resolve("build", "link-events-"));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
    await build({ entryPoints: ["tests/link-rendering.ts"], bundle: true, outfile: join(dir, "test.js") });
    const page = join(dir, "test.html");
    await writeFile(page, '<!doctype html><meta charset="utf-8"><main></main><output>pending</output><script src="test.js"></script>');
    const { stdout } = await promisify(execFile)(edge, [
        "--headless", "--no-first-run", "--disable-background-networking", "--disable-sync", "--disable-extensions",
        "--disable-gpu", "--disable-component-update", "--user-data-dir=" + join(dir, "profile"),
        "--dump-dom", "--virtual-time-budget=5000", pathToFileURL(page).href,
    ], { windowsHide: true, timeout: 60000 });
    assert.equal(stdout.match(/<output>(.*?)<\/output>/s)?.[1], "passed");
});
