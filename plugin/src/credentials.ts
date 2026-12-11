import { baseUrl, Destination, WebDavLogin } from "./webdav";

interface SafeStorage {
    isEncryptionAvailable(): boolean;
    encryptString(value: string): Uint8Array;
    decryptString(value: Buffer): string;
}

interface SecureStorage {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
    removeItem(key: string): Promise<void>;
}

interface CredentialHost {
    electron?: { remote?: { safeStorage?: SafeStorage } };
    Capacitor?: {
        getPlatform(): string;
        PluginHeaders?: { name: string }[];
        Plugins?: { SecureStorage?: SecureStorage };
    };
    localStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

interface LocalRecord {
    read(): Promise<string | null>;
    write(value: string): Promise<void>;
    remove(): Promise<void>;
}

class StorageUnavailable extends Error {
    constructor() { super("Encrypted storage is unavailable on this device. Check Obsidian and re-enter the password."); }
}

export function nativeRecord(host: CredentialHost, platform: string, vaultId: string): LocalRecord {
    if (!vaultId) throw new StorageUnavailable();
    const key = "madobsidian-webdav-" + vaultId;
    if (platform === "win32") {
        const safeStorage = () => {
            const safe = host.electron?.remote?.safeStorage;
            if (safe?.isEncryptionAvailable() !== true) throw new StorageUnavailable();
            return safe;
        };
        return {
            async read() {
                const safe = safeStorage();
                const encrypted = host.localStorage.getItem(key);
                return encrypted === null ? null : safe.decryptString(Buffer.from(encrypted, "base64"));
            },
            async write(value) {
                const encrypted = safeStorage().encryptString(value);
                host.localStorage.setItem(key, Buffer.from(encrypted).toString("base64"));
            },
            async remove() { host.localStorage.removeItem(key); },
        };
    } else if (platform === "android") {
        const cap = host.Capacitor;
        const secure = cap?.Plugins?.SecureStorage;
        if (cap?.getPlatform() === "android" && cap.PluginHeaders?.some(h => h.name === "SecureStorage") && secure) {
            return {
                read: () => secure.getItem(key),
                write: value => secure.setItem(key, value),
                remove: () => secure.removeItem(key),
            };
        }
    }
    throw new StorageUnavailable();
}

const reenter = "Re-enter the WebDAV password for this device in settings.";
const unavailable = "Cannot access the saved WebDAV password. " + reenter;

export class DeviceCredentials {
    private pending = Promise.resolve();
    constructor(private store: () => LocalRecord) {}

    private async read(destination: Destination): Promise<WebDavLogin | null> {
        const url = baseUrl(destination.baseUrl);
        const username = destination.username;
        await this.pending;
        try {
            const raw = await this.store().read();
            if (raw === null) return null;
            const saved = JSON.parse(raw);
            if (typeof saved?.password !== "string" || !saved.password) throw new Error();
            if (saved.baseUrl !== url || saved.username !== username) return null;
            return { baseUrl: url, username, password: saved.password };
        } catch (error) { throw error instanceof StorageUnavailable ? error : new Error(unavailable); }
    }

    async status(destination: Destination) {
        try {
            return await this.read(destination) ? "Password configured on this device." : "Enter a password for this account on this device.";
        } catch (error) { return error instanceof Error ? error.message : unavailable; }
    }

    async login(destination: Destination) {
        const login = await this.read(destination);
        if (!login || login.baseUrl !== baseUrl(destination.baseUrl) || login.username !== destination.username) {
            throw new Error(reenter);
        }
        return login;
    }

    private change(operation: (record: LocalRecord) => Promise<void>, failure: string) {
        const result = this.pending.then(() => operation(this.store())).catch(error => {
            throw error instanceof StorageUnavailable ? error : new Error(failure);
        });
        this.pending = result.catch(() => {});
        return result;
    }

    async replace(destination: Destination, password: string) {
        const url = baseUrl(destination.baseUrl);
        const username = destination.username;
        if (!username || username.includes(":") || !password) throw new Error("Enter a WebDAV username and password.");
        const value = JSON.stringify({ baseUrl: url, username, password });
        await this.change(async record => {
            await record.write(value);
            if (await record.read() !== value) throw new Error();
        }, "Could not save an encrypted password on this device. " + reenter);
    }

    forget() {
        return this.change(record => record.remove(), "Could not forget the password in device storage.");
    }
}
