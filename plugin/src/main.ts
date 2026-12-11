import { App, editorLivePreviewField, FileSystemAdapter, MarkdownRenderChild, Modal, Notice, Platform, Plugin, Setting, TAbstractFile, TFile } from "obsidian";
import { Availability } from "./availability";
import { Cache } from "./cache";
import { DeviceCredentials, nativeRecord } from "./credentials";
import { ArchiveSettings, TransferDialog } from "./settings";
import { defaults, DeviceSettings, loadSettings } from "./preferences";
import { download } from "./webdav";
import { linkedId, originalUriPrefix } from "./lookup";
import { liveLinks, watchLabel } from "./render";

class ReadingLabel extends MarkdownRenderChild {
    constructor(private link: HTMLAnchorElement, private id: string, private availability: Availability) {
        super(link);
    }

    onload() {
        const caption = Array.from(this.link.childNodes);
        this.register(watchLabel(this.link, this.id, this.availability));
        this.register(() => this.link.replaceChildren(...caption));
    }
}

class ObjectPrompt extends Modal {
    constructor(app: App, private submit: (id: string) => void) {
        super(app);
    }

    onOpen() {
        this.titleEl.setText("Open original");
        const uuid = this.contentEl.createEl("input", { type: "text", attr: { "aria-label": "Object UUID", placeholder: "Object UUID" } });
        const submit = () => { this.close(); this.submit(uuid.value); };
        new Setting(this.contentEl).addButton(button => button.setButtonText("Open original").onClick(submit));
        this.contentEl.onkeydown = event => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) submit();
        };
        uuid.focus();
    }

    onClose() { this.contentEl.empty(); }
}

const imageExtension = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|avif)$/i;
const videoExtension = /\.(?:mp4|mov|mkv|avi|webm|m4v)$/i;

class CachedMedia extends Modal {
    constructor(app: App, private path: string, private done: () => void) { super(app); }

    onOpen() {
        this.titleEl.setText(this.path.split("/").pop()!);
        const media = videoExtension.test(this.path) ? this.contentEl.createEl("video") : this.contentEl.createEl("img");
        if (media instanceof HTMLVideoElement) {
            media.controls = true;
            media.playsInline = true;
        }
        media.style.maxWidth = "100%";
        media.style.maxHeight = "65vh";
        media.onerror = () => this.contentEl.createEl("p", { text: "Obsidian could not display this cached file. Check resource access and media format." });
        media.src = this.app.vault.adapter.getResourcePath(this.path);
    }

    onClose() {
        const video = this.contentEl.querySelector("video");
        if (video) {
            video.onerror = null;
            video.pause();
            video.removeAttribute("src");
            video.load();
        }
        this.contentEl.empty();
        this.done();
    }
}

export default class ArchivePlugin extends Plugin {
    private availability!: Availability;
    private cache!: Cache;
    private prefs = { ...defaults };
    private deviceSettings!: DeviceSettings;
    private get vaultId() { return (this.app as App & { appId: string }).appId; }
    private credentials = new DeviceCredentials(() => nativeRecord(window,
        Platform.isAndroidApp ? "android" : Platform.isDesktopApp ? process.platform : "",
        this.vaultId));
    private settings!: ArchiveSettings;

    async onExternalSettingsChange() {
        await this.loadPreferences();
        this.settings?.redisplay();
    }

    private async loadPreferences() {
        try {
            await loadSettings(this, this.prefs);
        } catch {
            new Notice("Could not read or sanitize synchronized madObsidian settings. Check vault access and reload.");
        }
    }

    async onload() {
        const { vault } = this.app;
        this.deviceSettings = new DeviceSettings(window, this.vaultId);
        await this.loadPreferences();
        const availability = this.availability = new Availability(vault.adapter);
        const adapter = vault.adapter;
        // Reject linked cache ancestors on desktop before any cache write or removal.
        const safe = async (path: string) => {
            if (!(Platform.isDesktopApp && adapter instanceof FileSystemAdapter)) return;
            const { lstat }: typeof import("fs/promises") = require("fs/promises");
            let prefix = "";
            for (const part of path.split("/")) {
                prefix = prefix ? prefix + "/" + part : part;
                try {
                    const stat = await lstat(adapter.getFullPath(prefix));
                    if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) throw new Error("Linked cache paths are unsupported.");
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
                    throw error;
                }
            }
        };
        this.cache = new Cache(adapter, id => {
            availability.refresh(id);
            void this.settings.refresh();
        }, safe);
        this.register(() => this.cache.cancelAll());
        this.settings = new ArchiveSettings(this.app, this, this.prefs, this.deviceSettings, this.cache, this.credentials);
        this.addSettingTab(this.settings);
        this.addCommand({ id: "open-original", name: "Open original by UUID",
            callback: () => new ObjectPrompt(this.app, id => void this.openOriginal(id)).open() });
        this.registerObsidianProtocolHandler("madobsidian", params => this.openOriginal(params.id ?? ""));
        const readingLabels = new Map<HTMLAnchorElement, ReadingLabel>();
        this.register(() => {
            for (const label of readingLabels.values()) label.unload();
        });
        this.registerMarkdownPostProcessor((element, context) => {
            for (const link of element.querySelectorAll<HTMLAnchorElement>(`a[href^="${originalUriPrefix}"]`)) {
                const id = linkedId(link.getAttribute("href") ?? "");
                if (!id || readingLabels.has(link)) continue;
                const label = new ReadingLabel(link, id, availability);
                readingLabels.set(link, label);
                label.register(() => readingLabels.delete(link));
                context.addChild(label);
            }
        });
        this.registerEditorExtension(liveLinks(availability, editorLivePreviewField));
        const changed = (file: TAbstractFile) => availability.changed(file.path);
        this.registerEvent(vault.on("create", changed));
        this.registerEvent(vault.on("modify", changed));
        this.registerEvent(vault.on("delete", changed));
        this.registerEvent(vault.on("rename", (file, oldPath) => {
            availability.changed(oldPath);
            availability.changed(file.path);
        }));
        this.registerDomEvent(window, "focus", () => availability.refreshDisplayed());
        this.registerEvent(this.app.workspace.on("active-leaf-change", () => availability.refreshDisplayed()));
        this.registerDomEvent(document, "visibilitychange", () => {
            if (!document.hidden) availability.refreshDisplayed();
        });
    }

    async openOriginal(request: string) {
        const { vault, workspace } = this.app;
        const adapter = vault.adapter;
        try {
            await this.cache.activate(request, async (id, controller) => {
                const object = await this.availability.lookup(id);
                let path = object.localPath;
                if (!path) {
                    const dialog = new TransferDialog(this.app, object.name, object.size, controller);
                    dialog.open();
                    try {
                        const login = await this.credentials.login(this.prefs);
                        const bytes = await download(login, object, controller.signal, received => dialog.update(received));
                        await this.cache.publish(object, bytes, Math.round(this.deviceSettings.capacityGB * 1e9), controller.signal);
                        path = object.cachePath;
                    } finally { dialog.finish(); }
                } else if (path === object.cachePath) {
                    await this.cache.touch(object);
                }
                controller.signal.throwIfAborted();
                const media = imageExtension.test(path) || videoExtension.test(path);
                if (Platform.isAndroidApp && media) {
                    // Obsidian Android 1.15.1's own Open command uses this adapter method.
                    const mobile = adapter as typeof adapter & { open?: (path: string) => Promise<void> };
                    if (typeof mobile.open === "function") {
                        try {
                            await mobile.open(path);
                            return;
                        } catch {
                            controller.signal.throwIfAborted();
                        }
                    }
                    new Notice("External opening unavailable. Opening in Obsidian.");
                }
                if (Platform.isDesktopApp && process.platform === "win32" && adapter instanceof FileSystemAdapter && media) {
                    const { realpath }: typeof import("fs/promises") = require("fs/promises");
                    const file = adapter.getFullPath(path);
                    const base = await realpath(adapter.getBasePath());
                    const expected = base.replace(/[\\/]$/, "") + "\\" + path.replace(/\//g, "\\");
                    if ((await realpath(file)).toLowerCase() !== expected.toLowerCase()) {
                        throw new Error("Original resolves outside its recorded location.");
                    }
                    const shell: { openPath(path: string): Promise<string> } = require("electron").shell;
                    new Notice("Opening original in associated viewer…", 2000);
                    const error = await shell.openPath(file);
                    if (error) throw new Error(error);
                } else if (path === object.cachePath && media) {
                    await new Promise<void>(resolve => {
                        const viewer = new CachedMedia(this.app, object.cachePath, resolve);
                        controller.signal.addEventListener("abort", () => viewer.close(), { once: true });
                        viewer.open();
                    });
                } else {
                    const file = vault.getAbstractFileByPath(path);
                    if (!(file instanceof TFile)) throw new Error("Obsidian has not indexed this file and has no cache viewer for it.");
                    await workspace.getLeaf(true).openFile(file);
                }
            });
        } catch (error) {
            new Notice(error instanceof Error ? error.message : "Could not open original.");
        }
    }

}
