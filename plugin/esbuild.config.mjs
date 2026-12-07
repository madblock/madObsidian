import { build } from "esbuild";

if (process.argv.includes("--test")) {
    await build({
        entryPoints: ["tests/lookup.test.ts"], bundle: true, platform: "node",
        outfile: "build/lookup.test.cjs",
    });
} else {
    await build({
        entryPoints: ["src/main.ts"], bundle: true, format: "cjs", target: "es2018",
        external: ["obsidian", "@codemirror/state", "@codemirror/view", "@codemirror/language", "electron", "fs/promises"], outfile: "main.js",
    });
}
