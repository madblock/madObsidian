import { FileSystemAdapter, Modal, Notice, Platform, Plugin, Setting, TFile } from "obsidian";
import { originalPath, parseOriginalUri, parseUuid } from "./lookup";

class UuidPrompt extends Modal {
    constructor(private plugin: ArchivePlugin) { super(plugin.app); }

    onOpen() {
        this.titleEl.setText("Open archived original");
        let value = "";
        const submit = () => {
            this.close();
            void this.plugin.openOriginal(value);
        };
        new Setting(this.contentEl).setName("Object UUID").addText(text => {
            text.onChange(input => value = input);
            text.inputEl.addEventListener("keydown", event => {
                if (event.key === "Enter") submit();
            });
            text.inputEl.focus();
        }).addButton(button => button.setButtonText("Open").onClick(submit));
    }

    onClose() { this.contentEl.empty(); }
}

export default class ArchivePlugin extends Plugin {
    onload() {
        this.addCommand({ id: "open-original", name: "Open original by UUID",
            callback: () => new UuidPrompt(this).open() });
        this.registerObsidianProtocolHandler("madobsidian", params => this.openOriginal(params.id ?? ""));
        this.registerMarkdownPostProcessor(element => {
            for (const link of Array.from(element.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
                const href = link.getAttribute("href") ?? "";
                if (!href.toLowerCase().startsWith("madobsidian://")) continue;
                const id = parseOriginalUri(href);
                if (id) link.href = `obsidian://madobsidian?id=${id}`;
            }
        });
    }

    async openOriginal(request: string) {
        const windows = Platform.isDesktopApp && process.platform === "win32";
        const platform = windows ? "Windows" : Platform.isAndroidApp ? "Android" :
            Platform.isMobile ? "Mobile" : "Desktop";
        const report = [platform, `Requested UUID: ${request || "(missing)"}`];
        const { vault, workspace } = this.app;
        const adapter = vault.adapter;
        let availability = "unknown";
        let opening = "not attempted";
        try {
            const id = parseUuid(request);
            const directory = `objects/${id}`;
            const metadata = `${directory}/metadata.json`;
            report.push(`Metadata: ${metadata}`);
            if ((await adapter.stat(metadata))?.type !== "file") throw new Error("Metadata file missing.");
            const recorded = originalPath(await adapter.read(metadata), id);
            report.push(`Recorded original: ${recorded}`);
            const path = `${directory}/${recorded}`;
            if ((await adapter.stat(path))?.type !== "file") {
                availability = "no";
                let preview = "none";
                if (recorded.startsWith("originals/")) {
                    for (const name of ["preview.webp", "preview.mp4"]) {
                        if ((await adapter.stat(`${directory}/previews/${name}`))?.type === "file") {
                            preview = name;
                            break;
                        }
                    }
                }
                report.push(`Local preview: ${preview}`, "Remote retrieval is not yet implemented.");
            } else {
                availability = "yes";
                if (windows && adapter instanceof FileSystemAdapter &&
                    /\.(?:png|jpe?g|gif|webp|bmp|tiff?|avif|mp4|mov|mkv|avi|webm|m4v)$/i.test(path)) {
                    const { realpath }: typeof import("fs/promises") = require("fs/promises");
                    const file = adapter.getFullPath(path);
                    const base = await realpath(adapter.getBasePath());
                    const expected = base.replace(/[\\/]$/, "") + "\\" + path.replace(/\//g, "\\");
                    if ((await realpath(file)).toLowerCase() !== expected.toLowerCase()) {
                        throw new Error("Original resolves outside its recorded location.");
                    }
                    const shell: { openPath(path: string): Promise<string> } = require("electron").shell;
                    opening = "failed";
                    const error = await shell.openPath(file);
                    if (error) throw new Error(error);
                    opening = "system application accepted the file";
                } else {
                    const file = vault.getAbstractFileByPath(path);
                    if (!(file instanceof TFile)) throw new Error("Obsidian has not indexed the local file.");
                    opening = "failed";
                    await workspace.getLeaf(true).openFile(file);
                    opening = "opened in Obsidian";
                }
            }
        } catch (error) {
            report.push(error instanceof Error ? error.message : "Lookup or opening failed.");
        }
        report.push(`Local original: ${availability}`, `Opening: ${opening}`);
        new Notice(report.join("\n"), 15000);
    }
}
