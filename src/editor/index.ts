import { EditorState, StateField, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { blocks, render, math, inlineRanges, type Block } from "./render";
const el = (q: string) => document.querySelector<HTMLElement>(q)!;
const select = document.querySelector("select")!,
  dialog = document.querySelector("dialog")!;
type Bridge = {
  action: (name: string, value?: string) => void;
  asset: (path: string) => Promise<string>;
};
let bridge: Bridge,
  live = true,
  active = false,
  view: EditorView,
  path = "";
const folds = new Map<string, boolean>();
const assets = new Map<string, Promise<string>>();
function asset(ref: string) {
  let pending = assets.get(ref);
  if (!pending) {
    pending = bridge.asset(ref);
    if (assets.size >= 24) assets.delete(assets.keys().next().value!);
    assets.set(ref, pending);
  }
  return pending;
}
const refresh = StateEffect.define<void>();
function focus(pos: number) {
  active = true;
  view.dispatch({
    selection: { anchor: pos },
    effects: refresh.of(),
    scrollIntoView: true,
  });
  view.focus();
}
class Preview extends WidgetType {
  constructor(readonly b: Block) {
    super();
  }
  eq(other: Preview) {
    return (
      other.b.raw === this.b.raw &&
      other.b.kind === this.b.kind &&
      other.b.from === this.b.from
    );
  }
  toDOM() {
    const { raw, from, kind } = this.b;
    const box = document.createElement("div");
    box.className = "preview " + kind;
    box.innerHTML = render(this.b);
    const details = box.querySelector("details");
    if (details) {
      if (folds.has(raw)) details.open = folds.get(raw)!;
      details.ontoggle = () => {
        if (details.isConnected) {
          folds.set(raw, details.open);
          view.requestMeasure();
        }
      };
    }
    for (const img of box.querySelectorAll("img")) {
      asset(img.dataset.asset!)
        .then((src) => {
          if (src) img.src = src;
        })
        .catch(() => (img.title = "Attachment unavailable"));
    }
    const edit = document.createElement("button");
    edit.className = "edit";
    edit.textContent = kind === "yaml" ? "Edit YAML" : "Edit";
    if (details || box.querySelector("img,pre,table")) box.append(edit);
    if (kind === "code") {
      const copy = document.createElement("button");
      copy.textContent = "Copy";
      copy.className = "copy";
      copy.onclick = (e) => {
        e.stopPropagation();
        void navigator.clipboard.writeText(
          box.querySelector("code")!.textContent!,
        );
      };
      box.append(copy);
    }
    box.onmousedown = (e) => e.preventDefault();
    box.onclick = (e) => {
      const target = e.target as HTMLElement;
      const link = target.closest("a");
      if (link) {
        e.preventDefault();
        bridge.action(
          link.dataset.wiki ? "wiki" : "link",
          link.dataset.wiki || link.getAttribute("href")!,
        );
        return;
      }
      if (target.closest("summary")) return;
      if (target instanceof HTMLImageElement) {
        dialog.querySelector("img")!.src = target.src;
        dialog.showModal();
        return;
      }
      if (target instanceof HTMLInputElement) {
        const index = Array.from(box.querySelectorAll("input")).indexOf(target);
        const at =
          from + Array.from(raw.matchAll(/\[[ xX]\](?=\s)/g))[index].index! + 1;
        view.dispatch({
          changes: { from: at, to: at + 1, insert: target.checked ? "x" : " " },
        });
        return;
      }
      let offset = 0;
      const formula = target.closest(".katex");
      if (formula && kind !== "math")
        offset =
          Array.from(raw.matchAll(/(?<!\\)\$[^$\n]+\$/g))[
            Array.from(box.querySelectorAll(".katex")).indexOf(formula)
          ]?.index || 0;
      else if (kind === "line" && target !== edit) {
        const range = document.createRange();
        range.selectNodeContents(box);
        const caret = (document as any).caretPositionFromPoint?.(
          e.clientX,
          e.clientY,
        );
        if (caret && box.contains(caret.offsetNode)) {
          range.setEnd(caret.offsetNode, caret.offset);
          offset = Math.min(raw.length, range.toString().length);
        }
      }
      focus(from + offset);
    };
    return box;
  }
}
class InlineFormula extends WidgetType {
  constructor(readonly span: Block) {
    super();
  }
  eq(other: InlineFormula) {
    return (
      this.span.from === other.span.from && this.span.raw === other.span.raw
    );
  }
  toDOM() {
    const box = document.createElement("span");
    box.innerHTML = math(this.span.raw.slice(1, -1));
    box.onmousedown = (e) => e.preventDefault();
    box.onclick = () => focus(this.span.from + 1);
    return box;
  }
}
function decorate(s: EditorState) {
  if (!live) return Decoration.none;
  const ranges = [],
    sel = s.selection.main;
  for (const b of blocks(s.doc.toString())) {
    if (active && sel.from <= b.to && sel.to >= b.from) {
      if (b.kind === "line")
        for (const span of inlineRanges(b)) {
          if (sel.from <= span.to && sel.to >= span.from) {
            if (span.kind === "comment")
              ranges.push(
                Decoration.mark({ class: "muted" }).range(span.from, span.to),
              );
            continue;
          }
          ranges.push(
            Decoration.replace({
              widget:
                span.kind === "math" ? new InlineFormula(span) : undefined,
            }).range(span.from, span.to),
          );
        }
      if (b.kind === "comment")
        ranges.push(Decoration.mark({ class: "muted" }).range(b.from, b.to));
      continue;
    }
    if (b.kind === "comment")
      ranges.push(Decoration.replace({ block: true }).range(b.from, b.to));
    else
      ranges.push(
        Decoration.replace({ block: true, widget: new Preview(b) }).range(
          b.from,
          b.to,
        ),
      );
  }
  return Decoration.set(ranges, true);
}
const field = StateField.define({
  create: decorate,
  update: (v, t) =>
    t.docChanged || t.selection || t.effects.some((e) => e.is(refresh))
      ? decorate(t.state)
      : v,
  provide: (f) => EditorView.decorations.from(f),
});
// Enter the neighboring source line when the visual target is a block
// replacement. Within wrapped lines, keep CodeMirror's normal motion.
function step(direction: 1 | -1) {
  return (v: EditorView) => {
    const { doc, selection } = v.state;
    if (!live || !selection.main.empty) return false;
    const head = selection.main.head,
      line = doc.lineAt(head);
    const next = line.number + direction;
    if (next < 1 || next > doc.lines) return false;
    const cursor = v.coordsAtPos(head),
      edge = v.coordsAtPos(direction === 1 ? line.to : line.from);
    if (cursor && edge && Math.abs(cursor.top - edge.top) > 2) return false;
    const dest = doc.line(next);
    focus(dest.from + Math.min(head - line.from, dest.length));
    return true;
  };
}
function state(doc: string, anchor = 0) {
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [
      history(),
      keymap.of([
        { key: "ArrowUp", run: step(-1) },
        { key: "ArrowDown", run: step(1) },
        {
          key: "Ctrl-s",
          run: () => {
            bridge.action("save");
            return true;
          },
        },
        {
          key: "Mod-s",
          run: () => {
            bridge.action("save");
            return true;
          },
        },
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      markdown(),
      EditorView.lineWrapping,
      field,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) bridge.action("edit", u.state.doc.toString());
      }),
      EditorView.domEventHandlers({
        blur: () => {
          bridge.action("save");
        },
        focus: () => {
          if (!active) {
            active = true;
            queueMicrotask(() => view.dispatch({ effects: refresh.of() }));
          }
        },
      }),
    ],
  });
}
view = new EditorView({ parent: el("main"), state: state("") });
dialog.onclick = () => dialog.close();
select.onchange = () => bridge.action("choose", select.value);
for (const id of ["open", "tab", "scan", "reload", "overwrite"])
  el("#" + id).onclick = () => bridge.action(id);
el("#mode").onclick = () => {
  live = !live;
  el("#mode").textContent = live ? "Live" : "Source";
  view.dispatch({ effects: refresh.of() });
};
el("#rescan").onclick = () => bridge.action("scan");
Object.assign(window, {
  editor: {
    connect(b: Bridge) {
      bridge = b;
    },
    tab() {
      el("#tab").hidden = true;
    },
    theme(value: string) {
      document.documentElement.dataset.theme = value;
    },
    empty(key: string, root: string) {
      el("#cite").textContent = key || "(no citation key)";
      el("#vault").textContent =
        root || "Set the vault folder in MarkDB-Connect, then rescan.";
      el("#empty").hidden = false;
    },
    load(paths: string[], file: string, text: string) {
      const same = file === path && !!file,
        top = view.scrollDOM.scrollTop;
      active = same && active;
      if (!same) folds.clear();
      assets.clear();
      path = file;
      select.replaceChildren(
        ...paths.map(
          (p) => new Option(p.split("/").pop(), p, false, p === file),
        ),
      );
      select.title = file || "Matching notes";
      el("#empty").hidden = true;
      for (const control of document.querySelectorAll<HTMLButtonElement>(
        "#tab,#open,#mode",
      ))
        control.disabled = !file;
      select.disabled = !file;
      el("main").hidden = !file;
      view.setState(
        state(
          text,
          same ? Math.min(view.state.selection.main.head, text.length) : 0,
        ),
      );
      view.scrollDOM.scrollTop = same ? top : 0;
    },
    status(msg: string, conflict = false) {
      el("#status").dataset.state = msg;
      el("#status").textContent = msg;
      el("#status").title = msg;
      el("aside").hidden = !conflict;
    },
    text: () => view.state.doc.toString(),
    focus,
  },
});
