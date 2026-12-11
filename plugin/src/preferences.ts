import type { Plugin } from "obsidian";
import { baseUrl } from "./webdav";

export const defaults = {
    baseUrl: "https://algol64.duckdns.org/madobsidian/",
    username: "madobsidian",
    capacityGB: 5,
};
export type Preferences = typeof defaults;

// Use the same allowlist on load and on every synchronized write.
export function synchronizedSettings(raw: Partial<Preferences> | null): Preferences {
    let url = defaults.baseUrl;
    if (typeof raw?.baseUrl === "string") {
        try { url = baseUrl(raw.baseUrl); } catch { url = ""; }
    }
    const capacity = raw?.capacityGB;
    return {
        baseUrl: url,
        username: typeof raw?.username === "string" ? raw.username : defaults.username,
        capacityGB: typeof capacity === "number" && capacity > 0 && Number.isSafeInteger(Math.round(capacity * 1e9))
            ? capacity : defaults.capacityGB,
    };
}

export async function loadSettings(plugin: Pick<Plugin, "loadData" | "saveData">,
    prefs: Preferences) {
    const raw = await plugin.loadData().catch(() => {
        prefs.baseUrl = "";
        throw new Error("Could not read synchronized madObsidian settings.");
    });
    const clean = synchronizedSettings(raw);
    Object.assign(prefs, clean);
    if (raw && (Object.keys(raw).some(key => !Object.prototype.hasOwnProperty.call(clean, key)) ||
        Object.entries(clean).some(([key, value]) => raw[key] !== value))) {
        await plugin.saveData(clean);
    }
}
