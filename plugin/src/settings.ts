import { App, Modal, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import type { Cache } from "./cache";
import type { DeviceCredentials } from "./credentials";
import { Preferences, synchronizedSettings } from "./preferences";
import { baseUrl, testConnection } from "./webdav";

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
    constructor(app: App, private owner: Plugin, private prefs: Preferences, private cache: Cache,
        private credentials: DeviceCredentials) { super(app, owner); }
    private save() { return this.owner.saveData(synchronizedSettings(this.prefs)); }
    redisplay() { if (this.inventory) this.display(); }
    private async report(action: () => Promise<void>) {
        try { await action(); } catch (e) { new Notice(e instanceof Error ? e.message : "Operation failed."); }
    }
    display() {
        const el = this.containerEl;
        el.empty();
        const displayedAccount = { baseUrl: this.prefs.baseUrl, username: this.prefs.username };
        for (const [field, label] of [["baseUrl", "WebDAV base URL"], ["username", "Username"]] as const) {
            new Setting(el).setName(label).addText(t => {
                t.setValue(this.prefs[field]);
                t.inputEl.onchange = () => void this.report(async () => {
                    input.value = "";
                    try {
                        this.prefs[field] = field === "baseUrl" ? baseUrl(t.getValue()) : t.getValue();
                        displayedAccount[field] = this.prefs[field];
                    } finally { t.setValue(this.prefs[field]); }
                    void refreshStatus();
                    await this.save();
                });
            });
        }
        let input: HTMLInputElement;
        const password = new Setting(el).setName("Password").addText(t => {
            input = t.inputEl;
            input.type = "password";
            input.autocomplete = "new-password";
            input.setAttribute("aria-label", "New WebDAV password for this device");
        });
        let revision = 0;
        const refreshStatus = async () => {
            const current = ++revision;
            const status = await this.credentials.status(this.prefs);
            if (current === revision) password.setDesc(status);
        };
        password.addButton(b => b.setButtonText("Save password").onClick(() => this.report(async () => {
            const value = input.value;
            input.value = "";
            if (displayedAccount.baseUrl !== this.prefs.baseUrl || displayedAccount.username !== this.prefs.username) {
                throw new Error("WebDAV settings changed. Re-enter the password for the current account.");
            }
            await this.credentials.replace(displayedAccount, value);
            await refreshStatus();
            new Notice("Password saved on this device.");
        }))).addButton(b => b.setButtonText("Forget password").onClick(() => this.report(async () => {
            input.value = "";
            await this.credentials.forget();
            await refreshStatus();
        })));
        void refreshStatus();
        new Setting(el).addButton(b => b.setButtonText("Test connection").onClick(() => this.report(async () => {
            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), 15000);
            b.setDisabled(true);
            try {
                await testConnection(await this.credentials.login(this.prefs), controller.signal);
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
                    await this.save();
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
