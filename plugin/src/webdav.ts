import type { LocatedOriginal } from "./lookup";

export const defaults = {
    baseUrl: "https://algol64.duckdns.org/madobsidian/",
    username: "madobsidian",
    password: "",
    capacityGB: 5,
};
export type Preferences = typeof defaults;

export function baseUrl(input: string) {
    let url: URL;
    try { url = new URL(input); } catch { throw new Error("Enter an absolute HTTPS WebDAV address."); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new Error("Use an HTTPS WebDAV directory without embedded credentials, query or fragment.");
    }
    return url.href.endsWith("/") ? url.href : url.href + "/";
}

// permanentPath comes exclusively from validated per-object metadata.
export function originalUrl(base: string, object: LocatedOriginal) {
    return baseUrl(base) + object.permanentPath.split("/").map(encodeURIComponent).join("/");
}

async function request(url: string, prefs: Preferences, method: string, signal: AbortSignal) {
    if (!prefs.username || prefs.username.includes(":") || !prefs.password) {
        throw new Error("Enter the WebDAV username and password in settings.");
    }
    const credential = new TextEncoder().encode(prefs.username + ":" + prefs.password);
    const headers: Record<string, string> = { Authorization: "Basic " + btoa(Array.from(credential, b => String.fromCharCode(b)).join("")) };
    if (method === "PROPFIND") headers.Depth = "0";
    let response: Response;
    try {
        response = await fetch(url, { method, headers, signal, redirect: "error", credentials: "omit",
            cache: "no-store", referrerPolicy: "no-referrer" });
    } catch {
        if (signal.aborted) throw new Error("Download cancelled.");
        throw new Error("WebDAV unreachable from this device. Check connectivity, TLS, redirects and CORS.");
    }
    if (response.status === 401 || response.status === 403) throw new Error("WebDAV rejected the credentials or denied access.");
    const expected = method === "GET" ? 200 : 207;
    if (response.status !== expected) throw new Error("Unexpected WebDAV response (HTTP " + response.status + ").");
    return response;
}

export async function testConnection(prefs: Preferences, signal: AbortSignal) {
    const response = await request(baseUrl(prefs.baseUrl), prefs, "PROPFIND", signal);
    const xml = new DOMParser().parseFromString(await response.text(), "application/xml");
    if (xml.documentElement.namespaceURI !== "DAV:" || xml.documentElement.localName !== "multistatus") {
        throw new Error("Unexpected response to WebDAV collection check.");
    }
}

export function checkSize(actual: number, expected: number) {
    if (actual !== expected) throw new Error("Original size differs from metadata.");
}

export async function download(prefs: Preferences, object: LocatedOriginal, signal: AbortSignal,
    progress: (received: number) => void) {
    const response = await request(originalUrl(prefs.baseUrl, object), prefs, "GET", signal);
    if (!response.body?.getReader) throw new Error("This runtime does not expose a streaming response.");
    const reader = response.body.getReader();
    let received = 0;
    try {
        const bytes = new Uint8Array(object.size);
        while (true) {
            signal.throwIfAborted();
            let part;
            try { part = await reader.read(); } catch { throw new Error(signal.aborted ? "Download cancelled." : "Transfer interrupted."); }
            if (part.done) break;
            if (part.value.length > bytes.length - received) throw new Error("Original exceeds its recorded size.");
            bytes.set(part.value, received);
            received += part.value.length;
            progress(received);
        }
        checkSize(received, object.size);
        return bytes.buffer;
    } catch (error) {
        await reader.cancel().catch(() => undefined);
        throw error;
    } finally { reader.releaseLock(); }
}
