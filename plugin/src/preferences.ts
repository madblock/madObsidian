import type { Plugin } from "obsidian";
import { baseUrl } from "./webdav";

export const defaults = {
    baseUrl: "https://algol64.duckdns.org/madobsidian/",
    username: "madobsidian",
};
export type Preferences = typeof defaults;

// Use the same allowlist on load and on every synchronized write.
export function synchronizedSettings(raw: Partial<Preferences> | null): Preferences {
    let url = defaults.baseUrl;
    if (typeof raw?.baseUrl === "string") {
        try { url = baseUrl(raw.baseUrl); } catch { url = ""; }
    }
    return {
        baseUrl: url,
        username: typeof raw?.username === "string" ? raw.username : defaults.username,
    };
}

const defaultCapacityGB = 5;

function validCapacity(value: unknown): value is number {
    if (typeof value !== "number") return false;
    const bytes = Math.round(value * 1e9);
    return bytes > 0 && Number.isSafeInteger(bytes);
}

export class DeviceSettings {
    private readonly key: string;

    constructor(private host: { localStorage: Pick<Storage, "getItem" | "setItem"> }, vaultId: string) {
        this.key = "madobsidian-settings-" + vaultId;
    }

    get capacityGB(): number {
        try {
            const raw = this.host.localStorage.getItem(this.key);
            const capacity = raw === null ? null : JSON.parse(raw)?.capacityGB;
            return validCapacity(capacity) ? capacity : defaultCapacityGB;
        } catch { return defaultCapacityGB; }
    }

    set capacityGB(value: number) {
        if (!validCapacity(value)) throw new Error("Enter a positive cache capacity in GB.");
        try { this.host.localStorage.setItem(this.key, JSON.stringify({ capacityGB: value })); }
        catch { throw new Error("Could not save the cache capacity on this device."); }
    }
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
