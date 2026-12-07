import { syntaxTree } from "@codemirror/language";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { editorLivePreviewField, MarkdownRenderChild } from "obsidian";
import { Availability } from "./availability";
import { linkedId } from "./lookup";

export class ReadingLabel extends MarkdownRenderChild {
    constructor(private link: HTMLAnchorElement, private id: string, private availability: Availability) {
        super(link);
    }

    onload() {
        const original = this.link.textContent;
        this.register(this.availability.watch(this.id, label => this.link.textContent = label));
        this.register(() => this.link.textContent = original);
    }
}

const unsubscribe = new WeakMap<HTMLElement, () => void>();

class AvailabilityWidget extends WidgetType {
    constructor(private id: string, private availability: Availability) { super(); }

    eq(other: AvailabilityWidget) { return this.id === other.id && this.availability === other.availability; }

    toDOM(view: EditorView) {
        const span = view.dom.ownerDocument.createElement("small");
        unsubscribe.set(span, this.availability.watch(this.id, label => span.textContent = ` (${label})`));
        return span;
    }

    destroy(dom: HTMLElement) { unsubscribe.get(dom)?.(); }
}

function indicators(view: EditorView, availability: Availability): DecorationSet {
    const { state } = view;
    if (!state.field(editorLivePreviewField, false)) return Decoration.none;
    const tree = syntaxTree(state);
    const widgets = [];
    let lastLine = 0;
    for (const range of view.visibleRanges) {
        const first = Math.max(lastLine + 1, state.doc.lineAt(range.from).number);
        lastLine = state.doc.lineAt(range.to).number;
        for (let number = first; number <= lastLine; number++) {
            const line = state.doc.line(number);
            for (const match of line.text.matchAll(/\[original\]\(([^()\s]+)\)/g)) {
                const id = linkedId(match[1]);
                if (!id) continue;
                const end = line.from + match.index! + match[0].length;
                // Require a parsed link destination, so examples in code and comments stay plain.
                if (!/url|link/i.test(tree.resolveInner(end - 2).name)) continue;
                widgets.push(Decoration.widget({ widget: new AvailabilityWidget(id, availability), side: 1 }).range(end));
            }
        }
    }
    return Decoration.set(widgets);
}

export function liveIndicators(availability: Availability) {
    return ViewPlugin.fromClass(class {
        decorations: DecorationSet;
        constructor(view: EditorView) { this.decorations = indicators(view, availability); }
        update(update: ViewUpdate) {
            if (update.docChanged || update.viewportChanged ||
                syntaxTree(update.startState) !== syntaxTree(update.state) ||
                update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false)) {
                this.decorations = indicators(update.view, availability);
            }
        }
    }, { decorations: plugin => plugin.decorations });
}
