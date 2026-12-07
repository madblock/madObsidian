import { App, editorLivePreviewField, FileSystemAdapter, MarkdownRenderChild, Modal, Notice, Platform, Plugin, requestUrl, Setting, TAbstractFile, TFile } from "obsidian";
import { Availability } from "./availability";
import { downloadTestFile, verifyBytes } from "./cache-test";
import { linkedId, locateOriginal, originalUriPrefix } from "./lookup";
import { liveLinks, watchLabel } from "./render";

type Operation = "Open original" | "Download test file" | "Verify cached test file";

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
    constructor(app: App, private operation: Operation, private submit: (id: string, url: string) => void) {
        super(app);
    }

    onOpen() {
        this.titleEl.setText(this.operation);
        const uuid = this.contentEl.createEl("input", { type: "text", attr: { "aria-label": "Object UUID", placeholder: "Object UUID" } });
        const endpoint = this.operation === "Download test file" ? this.contentEl.createEl("input", {
            type: "url", attr: { "aria-label": "Disposable HTTPS endpoint", placeholder: "Disposable HTTPS endpoint" },
        }) : null;
        const submit = () => {
            const id = uuid.value;
            const url = endpoint?.value ?? "";
            this.close();
            this.submit(id, url);
        };
        new Setting(this.contentEl).addButton(button => button.setButtonText(this.operation).onClick(submit));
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
    constructor(app: App, private path: string) { super(app); }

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
    }
}

export default class ArchivePlugin extends Plugin {
    private availability!: Availability;
    private testing = false;

    onload() {
        const { vault } = this.app;
        const availability = this.availability = new Availability(vault.adapter);
        this.addCommand({ id: "open-original", name: "Open original by UUID",
            callback: () => new ObjectPrompt(this.app, "Open original", id => void this.openOriginal(id)).open() });
        for (const operation of ["Download test file", "Verify cached test file"] as const) {
            this.addCommand({ id: operation === "Download test file" ? "download-test" : "verify-test", name: operation,
                callback: () => new ObjectPrompt(this.app, operation, (id, url) => void this.cacheTest(operation, id, url)).open() });
        }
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
            const object = await this.availability.lookup(request);
            const path = object.localPath;
            if (!path) {
                new Notice("Remote retrieval is not yet implemented.");
                return;
            }
            const media = imageExtension.test(path) || videoExtension.test(path);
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
                new CachedMedia(this.app, path).open();
            } else {
                const file = vault.getAbstractFileByPath(path);
                if (!(file instanceof TFile)) throw new Error("Obsidian has not indexed this file and has no cache viewer for it.");
                await workspace.getLeaf(true).openFile(file);
            }
        } catch (error) {
            new Notice(error instanceof Error ? error.message : "Could not open original.");
        }
    }

    private async cacheTest(operation: Exclude<Operation, "Open original">, id: string, url: string) {
        if (this.testing) { new Notice("A cache test is already running."); return; }
        this.testing = true;
        const { vault } = this.app;
        const started = Date.now();
        try {
            const object = await locateOriginal(vault.adapter, id);
            if (operation === "Download test file") {
                await downloadTestFile(vault.adapter, object, url, endpoint => {
                    new Notice(`Requesting test file (${object.size} bytes expected).`);
                    return requestUrl({ url: endpoint, throw: false });
                });
                this.availability.refresh(object.id);
            } else {
                if (!await vault.adapter.exists(object.cachePath)) throw new Error("Cached test file missing.");
                const bytes = await vault.adapter.readBinary(object.cachePath);
                await verifyBytes(bytes, object);
            }
            const indexed = vault.getAbstractFileByPath(object.cachePath) instanceof TFile;
            new Notice(`${operation} succeeded. ${object.size} bytes, ${(Date.now() - started) / 1000} s. Indexed: ${indexed ? "yes" : "no"}.`, 12000);
        } catch (error) {
            new Notice(error instanceof Error ? error.message : "Cache test failed.", 12000);
        } finally {
            this.testing = false;
        }
    }
}
