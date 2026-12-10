import { App, Modal, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import type { Cache } from "./cache";
import { baseUrl, Preferences, testConnection } from "./webdav";

export function formatSize(bytes: number) {
    const units = ["B", "kB", "MB", "GB", "TB"];
    let unit = 0;
    while (bytes >= 1000 && unit < units.length - 1) { bytes /= 1000; unit++; }
    return bytes.toLocaleString(undefined, { maximumFractionDigits: 2 }) + " " + units[unit];
}

export class TransferDialog extends Modal {
    private bar!: HTMLProgressElement;
    private label!: HTMLElement;
    constructor(app: App, private filename: string, private size: number, private controller: AbortController) { super(app); }
    onOpen() {
        this.titleEl.setText("Download original");
        this.contentEl.createEl("p", { text: this.filename });
        this.bar = this.contentEl.createEl("progress");
        this.bar.max = this.size || 1;
        this.label = this.contentEl.createEl("div");
        this.update(0);
        new Setting(this.contentEl).addButton(b => b.setButtonText("Cancel").onClick(() => this.close()));
    }
    update(received: number) {
        this.bar.value = received;
        this.label.setText(formatSize(received) + " / " + formatSize(this.size));
    }
    private finished = false;
    finish() { this.finished = true; this.close(); }
    onClose() { if (!this.finished) this.controller.abort(); this.contentEl.empty(); }
}

class ConfirmClear extends Modal {
    constructor(app: App, private confirmed: () => void) { super(app); }
    onOpen() {
        this.titleEl.setText("Remove all cached originals on this device?");
        new Setting(this.contentEl).addButton(b => b.setButtonText("Cancel").onClick(() => this.close()))
            .addButton(b => b.setButtonText("Clear cache").setWarning().onClick(() => { this.close(); this.confirmed(); }));
    }
    onClose() { this.contentEl.empty(); }
}

export class ArchiveSettings extends PluginSettingTab {
    private inventory?: HTMLElement;
    constructor(app: App, private owner: Plugin, private prefs: Preferences, private cache: Cache) { super(app, owner); }
    private async report(action: () => Promise<void>) {
        try { await action(); } catch (e) { new Notice(e instanceof Error ? e.message : "Operation failed."); }
    }
    display() {
        const el = this.containerEl;
        el.empty();
        el.createEl("p", { text: "Credentials are readable in synchronized plugin data.json and may be included in Restic backups. Exclude .obsidian from WebDAV." });
        for (const [field, label] of [["baseUrl", "WebDAV base URL"], ["username", "Username"], ["password", "Password"]] as const) {
            new Setting(el).setName(label).addText(t => {
                if (field === "password") t.inputEl.type = "password";
                t.setValue(this.prefs[field]);
                t.inputEl.onchange = () => void this.report(async () => {
                    try {
                        this.prefs[field] = field === "baseUrl" ? baseUrl(t.getValue()) : t.getValue();
                    } finally { t.setValue(this.prefs[field]); }
                    await this.owner.saveData(this.prefs);
                });
            });
        }
        new Setting(el).addButton(b => b.setButtonText("Test connection").onClick(() => this.report(async () => {
            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), 15000);
            b.setDisabled(true);
            try {
                await testConnection(this.prefs, controller.signal);
                new Notice("WebDAV connection succeeded.");
            } catch (error) {
                if (controller.signal.aborted) throw new Error("WebDAV connection timed out.");
                throw error;
            } finally { clearTimeout(timer); b.setDisabled(false); }
        })));
        new Setting(el).setName("Maximum cache size (GB)").setDesc("1 GB = 1,000,000,000 bytes. Applied at the next download.")
            .addText(t => {
                t.setValue(String(this.prefs.capacityGB));
                t.inputEl.type = "number";
                t.inputEl.onchange = () => void this.report(async () => {
                    const value = Number(t.getValue());
                    if (!Number.isFinite(value) || value <= 0 || !Number.isSafeInteger(Math.round(value * 1e9))) {
                        throw new Error("Enter a positive cache capacity in GB.");
                    }
                    this.prefs.capacityGB = value;
                    await this.owner.saveData(this.prefs);
                });
            });
        this.inventory = el.createDiv();
        void this.refresh(true);
    }
    hide() { this.inventory = undefined; }
    async refresh(reconcile = false) {
        const container = this.inventory;
        if (!container) return;
        await this.report(async () => {
            const entries = await this.cache.list(reconcile);
            if (container !== this.inventory) return;
            container.empty();
            const size = entries.reduce((sum, e) => sum + e.size, 0);
            new Setting(container).setName("This device: " + entries.length + " cached · " + formatSize(size))
                .addButton(b => b.setButtonText("Clear cache").setDisabled(!entries.length).onClick(() =>
                    new ConfirmClear(this.app, () => void this.report(async () => { await this.cache.remove(); await this.refresh(); })).open()));
            for (const entry of entries) {
                new Setting(container).setName(entry.name).setDesc(formatSize(entry.size)).addButton(b =>
                    b.setButtonText("Remove").onClick(() => this.report(async () => {
                        await this.cache.remove(entry.id, entry.name);
                        await this.refresh();
                    })));
            }
        });
    }
}
