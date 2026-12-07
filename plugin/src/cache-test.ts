import type { DataAdapter, RequestUrlResponse } from "obsidian";
import { cacheRoot, LocatedOriginal } from "./lookup";

type CacheAdapter = Pick<DataAdapter, "exists" | "mkdir" | "writeBinary" | "stat" | "rename" | "remove">;
type GetBinary = (url: string) => Promise<Pick<RequestUrlResponse, "status" | "arrayBuffer">>;

export function testEndpoint(value: string) {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("Enter an absolute HTTPS test URL."); }
    if (url.protocol !== "https:" || url.username || url.password) {
        throw new Error("Use a direct HTTPS test URL without embedded credentials.");
    }
    return url.href;
}

export async function verifyBytes(bytes: ArrayBuffer, object: LocatedOriginal) {
    if (bytes.byteLength !== object.size) throw new Error("Byte count differs from metadata.");
    if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 is unavailable on this device.");
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
    if (hex !== object.sha256) throw new Error("SHA-256 differs from metadata.");
}

export async function downloadTestFile(adapter: CacheAdapter, object: LocatedOriginal, endpoint: string, get: GetBinary) {
    const url = testEndpoint(endpoint);
    if (object.localPath) throw new Error("Use a disposable object with no local original.");
    let response;
    try { response = await get(url); } catch { throw new Error("HTTPS test request failed."); }
    if (response.status !== 200) throw new Error(`Test endpoint returned HTTP ${response.status}.`);
    const bytes = response.arrayBuffer;
    await verifyBytes(bytes, object);
    for (const dir of [cacheRoot, `${cacheRoot}/${object.id}`]) {
        if (!await adapter.exists(dir)) await adapter.mkdir(dir);
    }
    const partial = `${cacheRoot}/${object.id}.part`;
    try {
        await adapter.writeBinary(partial, bytes);
        if ((await adapter.stat(partial))?.size !== object.size) throw new Error("Incomplete cache write.");
        if (await adapter.exists(object.cachePath)) throw new Error("Cached file already exists.");
        await adapter.rename(partial, object.cachePath);
    } finally {
        if (await adapter.exists(partial)) await adapter.remove(partial);
    }
}
