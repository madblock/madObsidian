import { defineLanguageFacet, Language } from "@codemirror/language";
import { Compartment, EditorState, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { parser } from "@lezer/markdown";
import { Availability } from "../src/availability";
import { liveLinks } from "../src/render";

function check(condition: boolean, message: string) {
    if (!condition) throw new Error(message);
}

// Model the editor's end-of-link icon and its two distinct bubbling event routes.
class ExternalIcon extends WidgetType {
    toDOM() {
        const icon = document.createElement("span");
        icon.className = "external-link";
        return icon;
    }
}

async function run() {
    const id = "ad645da2-f1dc-4adf-885d-1172759aaa23";
    const uri = "obsidian://madobsidian?id=" + id;
    const source = `Header\n[Open original video](${uri})`;
    let present = true;
    const availability = new Availability({
        read: async () => JSON.stringify({ id, original_filename: "clip.mp4", original_path: "originals/clip.mp4",
            size_bytes: 3, sha256: "0".repeat(64) }),
        stat: async path => path.endsWith("metadata.json") || present && path.endsWith("originals/clip.mp4") ?
            { type: "file", size: 3, mtime: 0, ctime: 0 } : null,
    });
    const mount = document.querySelector("main")!;
    const plugin = new Compartment();
    const mode = StateField.define({ create: () => true, update: (live: boolean) => live });
    const icon = Decoration.widget({ widget: new ExternalIcon() }).range(source.length);
    const view = new EditorView({ parent: mount, state: EditorState.create({
        doc: source, extensions: [new Language(defineLanguageFacet(), parser), mode,
            EditorView.decorations.of(Decoration.set([icon])), plugin.of(liveLinks(availability, mode))],
    }) });
    const dispatches: string[] = [];
    view.contentDOM.addEventListener("click", event => {
        const link = (event.target as Element).closest("a.external-link");
        if (link) {
            event.preventDefault();
            dispatches.push(link.getAttribute("href")!);
        }
    });
    mount.addEventListener("click", event => {
        // Obsidian's editor-token handler also sees a click handled by the anchor delegate.
        // It skips opaque widget ancestors except when they are external links or draggable.
        for (let el = event.target as HTMLElement; el !== view.contentDOM; el = el.parentElement!) {
            if (el.contentEditable === "false" && !el.classList.contains("external-link") && !el.draggable) return;
        }
        dispatches.push(uri);
    });
    const exercise = async () => {
        await availability.lookup(id);
        const anchors = view.contentDOM.querySelectorAll("a");
        check(anchors.length === 1 && anchors[0].href === uri, "expected one native anchor");
        check(anchors[0].textContent === (present ? "Open original" : "Download original"), "incorrect action label");
        for (const ctrlKey of [false, true]) {
            dispatches.length = 0;
            anchors[0].dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey }));
            const icons = view.contentDOM.querySelectorAll(".external-link").length;
            check(icons === 1 && dispatches.length === 1 && dispatches[0] === uri,
                `Ctrl=${ctrlKey}: ${icons} icon owners, ${dispatches.length} URI dispatches`);
        }
    };
    try {
        await exercise();
        view.dispatch({ selection: { anchor: source.indexOf("video") } });
        check(!view.contentDOM.querySelector("a"), "selected link should expose source");
        view.dispatch({ selection: { anchor: 0 } });
        await exercise();
        present = false;
        availability.refreshDisplayed();
        await exercise();
        view.dispatch({ effects: plugin.reconfigure([]) });
        check(!view.contentDOM.querySelector("a"), "widget survived extension removal");
        check(view.contentDOM.querySelectorAll(".external-link").length === 1, "native icon missing after unload");
        view.dispatch({ effects: plugin.reconfigure(liveLinks(availability, mode)) });
        await exercise();
    } finally {
        view.destroy();
    }
}

const output = document.querySelector("output")!;
void run().then(() => output.textContent = "passed", error => output.textContent = String(error));
