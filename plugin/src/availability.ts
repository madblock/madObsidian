import { cacheRoot, LocatedOriginal, locateOriginal } from "./lookup";
import type { DataAdapter } from "obsidian";

type Listener = (label: string) => void;

interface DisplayedObject {
    listeners: Set<Listener>;
    pending?: Promise<LocatedOriginal>;
}

// Keep subscriptions only while a link is rendered.
export class Availability {
    private displayed = new Map<string, DisplayedObject>();

    constructor(private adapter: Pick<DataAdapter, "read" | "stat">) {}

    watch(id: string, listener: Listener) {
        const entry = this.displayed.get(id) ?? { listeners: new Set<Listener>() };
        this.displayed.set(id, entry);
        entry.listeners.add(listener);
        if (!entry.pending) this.refresh(id);
        return () => {
            entry.listeners.delete(listener);
            if (!entry.listeners.size) this.displayed.delete(id);
        };
    }

    lookup(request: string) {
        const id = request.trim().toLowerCase();
        const pending = locateOriginal(this.adapter, id);
        const entry = this.displayed.get(id);
        if (!entry) return pending;
        entry.pending = pending;
        const display = (label: string) => {
            if (entry.pending !== pending) return;
            entry.pending = undefined;
            for (const listener of entry.listeners) listener(label);
        };
        void pending.then(
            object => display(object.localPath ? "Open original" : "Download original"),
            () => display("Original unavailable"),
        );
        return pending;
    }

    refresh(id: string) {
        if (this.displayed.has(id)) void this.lookup(id);
    }

    refreshDisplayed() {
        for (const id of this.displayed.keys()) this.refresh(id);
    }

    changed(path: string) {
        const [root, id, area] = path.split("/");
        if (root !== "objects" && root !== cacheRoot) return;
        if (!id) this.refreshDisplayed();
        else if (root === cacheRoot || !area || ["metadata.json", "originals", "shared"].includes(area)) {
            this.refresh(id);
        }
    }
}
