import { syntaxTree } from "@codemirror/language";
import { Prec, Range, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { parser } from "@lezer/markdown";
import { Availability } from "./availability";
import { linkedId, originalUriPrefix } from "./lookup";

export function watchLabel(link: HTMLAnchorElement, id: string, availability: Availability) {
    link.textContent = "Original";
    return availability.watch(id, label => link.textContent = label);
}

const unsubscribe = new WeakMap<HTMLElement, () => void>();

class OriginalLinkWidget extends WidgetType {
    constructor(private id: string, private availability: Availability) { super(); }

    eq(other: OriginalLinkWidget) { return this.id === other.id && this.availability === other.availability; }

    toDOM(view: EditorView) {
        const doc = view.dom.ownerDocument;
        // The editor treats a non-editable widget as opaque. An external-link
        // anchor used as the widget root also opts into editor-token clicks.
        const widget = doc.createElement("span");
        widget.contentEditable = "false";
        const link = widget.appendChild(doc.createElement("a"));
        link.href = originalUriPrefix + this.id;
        link.className = "external-link";
        // Keep the editor selection still until the anchor receives its click.
        widget.onmousedown = event => {
            if (event.button === 0) event.preventDefault();
        };
        unsubscribe.set(widget, watchLabel(link, this.id, this.availability));
        return widget;
    }

    destroy(dom: HTMLElement) {
        dom.onmousedown = null;
        unsubscribe.get(dom)?.();
        unsubscribe.delete(dom);
    }
}

// Obsidian supplies the document context (including code blocks and comments).
// Use the Markdown parser for the bounds of inline links on candidate lines.
const lineParser = parser.configure({ remove: ["IndentedCode"] });

export function linkDecorations(view: Pick<EditorView, "state" | "visibleRanges">, availability: Availability): DecorationSet {
    const { state } = view;
    const tree = syntaxTree(state);
    const widgets: Range<Decoration>[] = [];
    let lastLine = 0;
    for (const range of view.visibleRanges) {
        const first = Math.max(lastLine + 1, state.doc.lineAt(range.from).number);
        lastLine = state.doc.lineAt(range.to).number;
        for (let number = first; number <= lastLine; number++) {
            const line = state.doc.line(number);
            if (!line.text.includes(originalUriPrefix)) continue;
            lineParser.parse(line.text).iterate({ enter(node) {
                if (node.name === "Image") return false;
                if (node.name !== "Link") return;
                const url = node.node.getChild("URL");
                if (!url) return false;
                const href = line.text.slice(url.from, url.to).replace(/^<|>$/g, "");
                const id = linkedId(href);
                if (!id || !/url|link/i.test(tree.resolveInner(line.from + url.from + 1).name)) return false;
                const from = line.from + node.from;
                const to = line.from + node.to;
                if (state.selection.ranges.some(selection => selection.from <= to && selection.to >= from)) return false;
                const widget = new OriginalLinkWidget(id, availability);
                // Include Obsidian's zero-width external-link icon at the closing parenthesis.
                widgets.push(Decoration.replace({ widget, inclusive: true }).range(from, to));
                return false;
            } });
        }
    }
    return Decoration.set(widgets);
}

export function liveLinks(availability: Availability, livePreview: StateField<boolean>) {
    return Prec.highest(ViewPlugin.fromClass(class {
        decorations: DecorationSet;
        constructor(view: EditorView) { this.decorations = this.render(view); }
        render(view: EditorView) {
            return view.state.field(livePreview, false) ? linkDecorations(view, availability) : Decoration.none;
        }
        update(update: ViewUpdate) {
            if (update.docChanged || update.viewportChanged || update.selectionSet ||
                syntaxTree(update.startState) !== syntaxTree(update.state) ||
                update.startState.field(livePreview, false) !== update.state.field(livePreview, false)) {
                this.decorations = this.render(update.view);
            }
        }
    }, { decorations: plugin => plugin.decorations }));
}
