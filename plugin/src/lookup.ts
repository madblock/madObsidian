import type { DataAdapter } from "obsidian";

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const originalUriPrefix = "obsidian://madobsidian?id=";
export const cacheRoot = ".madobsidian-cache";

export function parseUuid(input: string): string {
    const id = input.trim().toLowerCase();
    if (!uuidPattern.test(id)) throw new Error("Enter a hyphenated UUID.");
    return id;
}

export function linkedId(href: string): string | null {
    if (!href.startsWith(originalUriPrefix)) return null;
    const id = href.slice(originalUriPrefix.length);
    return uuidPattern.test(id) ? id.toLowerCase() : null;
}

export function validLeaf(name: unknown): name is string {
    return typeof name === "string" && name.length > 0 && !/[<>:"/\\|?*\x00-\x1f]|[. ]$/u.test(name)
        && !/^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *([.]|$)/i.test(name);
}

export function originalMetadata(raw: string, id: string) {
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        throw new Error("metadata.json contains invalid JSON.");
    }
    if (!data || data.id !== id) throw new Error("Metadata ID does not match the requested object.");
    const name = data.original_filename;
    if (!validLeaf(name)) {
        throw new Error("Invalid original_filename in metadata.");
    }
    if (data.original_path !== `shared/${name}` && data.original_path !== `originals/${name}`) {
        throw new Error("Invalid original_path in metadata.");
    }
    if (!Number.isSafeInteger(data.size_bytes) || data.size_bytes < 0 ||
        typeof data.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(data.sha256)) {
        throw new Error("Invalid size_bytes or sha256 in metadata.");
    }
    return {
        name,
        permanentPath: `objects/${id}/${data.original_path}`,
        cachePath: `${cacheRoot}/${id}/${name}`,
        size: data.size_bytes as number,
        sha256: data.sha256.toLowerCase() as string,
    };
}

export async function locateOriginal(adapter: Pick<DataAdapter, "stat" | "read">, request: string) {
    const id = parseUuid(request);
    const path = `objects/${id}/metadata.json`;
    if ((await adapter.stat(path))?.type !== "file") throw new Error(`Missing metadata for ${id}.`);
    const object = originalMetadata(await adapter.read(path), id);
    for (const localPath of [object.permanentPath, object.cachePath]) {
        const stat = await adapter.stat(localPath);
        if (stat?.type === "file" && (localPath === object.permanentPath || stat.size === object.size)) {
            return { ...object, id, localPath };
        }
    }
    return { ...object, id, localPath: null };
}

export type LocatedOriginal = Awaited<ReturnType<typeof locateOriginal>>;
