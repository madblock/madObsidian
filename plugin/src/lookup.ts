const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseUuid(input: string): string {
    const id = input.trim().toLowerCase();
    if (!uuidPattern.test(id)) throw new Error("Enter a hyphenated UUID.");
    return id;
}

export function parseOriginalUri(uri: string): string | null {
    const match = /^(?:madobsidian:\/\/|obsidian:\/\/madobsidian\?id=)([0-9a-f-]+)$/i.exec(uri);
    return match && uuidPattern.test(match[1]) ? match[1].toLowerCase() : null;
}

export function originalPath(raw: string, id: string): string {
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        throw new Error("metadata.json contains invalid JSON.");
    }
    if (!data || data.id !== id) throw new Error("Metadata ID does not match the requested object.");
    const name = data.original_filename;
    if (typeof name !== "string" || !name || /[<>:"/\\|?*\x00-\x1f]|[. ]$/u.test(name)
        || /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *([.]|$)/i.test(name)) {
        throw new Error("Invalid original_filename in metadata.");
    }
    if (data.original_path !== `shared/${name}` && data.original_path !== `originals/${name}`) {
        throw new Error("Invalid original_path in metadata.");
    }
    return data.original_path;
}
