import type { DataAdapter } from "obsidian";
import { cacheRoot, linkedId, LocatedOriginal, originalUriPrefix, parseUuid, validLeaf } from "./lookup";
import { checkSize } from "./webdav";

type Storage = Pick<DataAdapter, "exists" | "list" | "stat" | "mkdir" | "read" | "write" | "writeBinary" | "rename" | "remove" | "rmdir">;
export interface Entry { id: string; name: string; size: number; accessed: number }
const index = cacheRoot + "/cache-index.json";
const folder = (id: string) => cacheRoot + "/" + parseUuid(id);
const pathOf = (entry: Entry) => folder(entry.id) + "/" + entry.name;

export class Cache {
    private entries = new Map<string, Entry>();
    private ready = false;
    private queue = Promise.resolve();
    private active = new Map<string, AbortController>();

    constructor(private disk: Storage, private refresh: (id: string) => void,
        private safe: (path: string) => Promise<void> = async () => {}) {}

    async activate(input: string, operation: (id: string, controller: AbortController) => Promise<void>) {
        const id = parseUuid(input);
        if (this.active.has(id)) return;
        const controller = new AbortController();
        this.active.set(id, controller);
        try {
            await this.queue;
            await operation(id, controller);
        } finally { this.active.delete(id); }
    }

    cancelAll() { for (const controller of this.active.values()) controller.abort(); }

    private serial<T>(work: () => Promise<T>, reconcile = false) {
        const result = this.queue.then(async () => {
            if (!this.ready || reconcile) await this.load();
            return work();
        });
        this.queue = result.then(() => {}, () => {});
        return result;
    }

    private async load() {
        this.ready = false;
        this.entries.clear();
        await this.safe(cacheRoot);
        if (await this.disk.exists(cacheRoot)) {
            await this.safe(index);
            let times: Record<string, number> | null = null;
            if (await this.disk.exists(index)) {
                const raw = await this.disk.read(index);
                try { times = JSON.parse(raw); } catch { /* Rebuild access times from file mtimes. */ }
            }
            const root = await this.disk.list(cacheRoot);
            for (const path of root.files) {
                const part = path.slice(cacheRoot.length + 1);
                if (path === cacheRoot + "/" + part && part.endsWith(".part") && linkedId(originalUriPrefix + part.slice(0, -5))) {
                    await this.safe(path);
                    await this.disk.remove(path);
                }
            }
            for (const dir of root.folders) {
                const id = linkedId(originalUriPrefix + dir.slice(cacheRoot.length + 1));
                if (!id || dir !== folder(id)) continue;
                await this.safe(dir);
                for (const path of (await this.disk.list(dir)).files) {
                    const name = path.slice(dir.length + 1);
                    if (!validLeaf(name) || path !== dir + "/" + name) continue;
                    await this.safe(path);
                    const stat = await this.disk.stat(path);
                    if (stat?.type !== "file") continue;
                    const time = times?.[path];
                    this.entries.set(path, { id, name, size: stat.size,
                        accessed: typeof time === "number" && Number.isFinite(time) ? time : stat.mtime });
                }
            }
        }
        this.ready = true;
    }

    private async save() {
        await this.safe(index);
        await this.disk.write(index, JSON.stringify(Object.fromEntries(
            Array.from(this.entries, ([path, entry]) => [path, entry.accessed])
        )));
    }

    list(reconcile = false) {
        return this.serial(async () => Array.from(this.entries.values(), entry => ({ ...entry })), reconcile);
    }

    touch(object: LocatedOriginal) {
        return this.serial(async () => {
            await this.safe(object.cachePath);
            this.entries.set(object.cachePath, { id: object.id, name: object.name, size: object.size, accessed: Date.now() });
            await this.save();
        });
    }

    private async discard(entry: Entry) {
        const path = pathOf(entry);
        await this.safe(path);
        if (await this.disk.exists(path)) await this.disk.remove(path);
        this.entries.delete(path);
        this.refresh(entry.id);
        const dir = folder(entry.id);
        if (await this.disk.exists(dir)) {
            const remaining = await this.disk.list(dir);
            if (!remaining.files.length && !remaining.folders.length) await this.disk.rmdir(dir, false);
        }
    }

    remove(id?: string, name?: string) {
        return this.serial(async () => {
            const selected = [...this.entries.values()].filter(e => id === undefined || (e.id === id && e.name === name));
            if (selected.some(e => this.active.has(e.id))) throw new Error("Close the active original or wait for its transfer.");
            for (const entry of selected) await this.discard(entry);
            if (selected.length) await this.save();
        });
    }

    publish(object: LocatedOriginal, bytes: ArrayBuffer, limit: number, signal: AbortSignal) {
        return this.serial(async () => {
            signal.throwIfAborted();
            checkSize(bytes.byteLength, object.size);
            const dir = folder(object.id);
            const partial = dir + ".part";
            await this.safe(partial);
            if (!await this.disk.exists(cacheRoot)) await this.disk.mkdir(cacheRoot);
            try {
                await this.disk.writeBinary(partial, bytes);
                const stat = await this.disk.stat(partial);
                if (stat?.type !== "file") throw new Error("Incomplete cache write.");
                checkSize(stat.size, object.size);
                signal.throwIfAborted();
                const others = [...this.entries.values()].filter(e => pathOf(e) !== object.cachePath);
                let used = others.reduce((sum, e) => sum + e.size, 0);
                const target = Math.max(0, limit - object.size);
                const victims = others.filter(e => !this.active.has(e.id)).sort((a, b) => a.accessed - b.accessed);
                if (used - victims.reduce((sum, e) => sum + e.size, 0) > target) {
                    throw new Error("Cache space is in use. Close the active original and retry.");
                }
                for (const victim of victims) {
                    if (used <= target) break;
                    signal.throwIfAborted();
                    if (this.active.has(victim.id)) throw new Error("Cache entry is in use. Retry the download.");
                    await this.discard(victim);
                    used -= victim.size;
                }
                await this.safe(object.cachePath);
                if (!await this.disk.exists(dir)) await this.disk.mkdir(dir);
                if (await this.disk.exists(object.cachePath)) {
                    // A size-mismatched disposable copy is a lookup miss.
                    if ((await this.disk.stat(object.cachePath))?.type !== "file") throw new Error("Cache destination is occupied.");
                    await this.disk.remove(object.cachePath);
                    this.entries.delete(object.cachePath);
                }
                signal.throwIfAborted();
                try {
                    await this.disk.rename(partial, object.cachePath);
                    signal.throwIfAborted();
                    this.entries.set(object.cachePath, { id: object.id, name: object.name, size: object.size, accessed: Date.now() });
                    await this.save();
                    signal.throwIfAborted();
                } catch (error) {
                    // Mobile adapters may fail after creating the destination.
                    if (await this.disk.exists(object.cachePath)) await this.disk.remove(object.cachePath);
                    this.entries.delete(object.cachePath);
                    this.refresh(object.id);
                    throw error;
                }
                this.refresh(object.id);
            } finally {
                if (await this.disk.exists(partial)) await this.disk.remove(partial);
            }
        });
    }
}
