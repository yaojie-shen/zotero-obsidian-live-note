import { channel, fromPeer, type ToEditor, type ToHost } from "../protocol";
import { EditorState, StateField, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
  undo,
} from "@codemirror/commands";
import { toMarkdown } from "../core/markdown";
import { markdown, markdownKeymap } from "@codemirror/lang-markdown";
import {
  blocks,
  render,
  math,
  inlineRanges,
  noteOptions,
  type Block,
} from "./render";
const el = (q: string) => document.querySelector<HTMLElement>(q)!;
const select = document.querySelector("select")!,
  dialog = document.querySelector("dialog")!;
const token = location.hash.slice(1);
let docID = 0,
  assetID = 0,
  applying = false;
const requests = new Map<number, (src: string) => void>();
function send(message: ToHost) {
  window.parent.postMessage({ channel, token, ...message }, "*");
}
function action(name: string, value?: string) {
  send({ type: "action", docID, name, value });
}
function requestAsset(ref: string) {
  const id = ++assetID;
  return new Promise<string>((resolve) => {
    const timer = window.setTimeout(() => {
      requests.delete(id);
      resolve("");
    }, 30000);
    requests.set(id, (src) => {
      window.clearTimeout(timer);
      requests.delete(id);
      resolve(src);
    });
    send({ type: "asset", docID, id, ref });
  });
}
let live = true,
  active = false,
  view: EditorView,
  path = "";
const folds = new Map<string, boolean>();
const assets = new Map<string, Promise<string>>();
function asset(ref: string) {
  let pending = assets.get(ref);
  if (!pending) {
    pending = requestAsset(ref);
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
    if (kind === "callout" || details || box.querySelector("img,pre,table"))
      box.append(edit);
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
        action(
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
          const container = target.closest("li,h1,h2,h3,h4,h5,h6");
          if (container && container.contains(caret.offsetNode))
            range.selectNodeContents(container);
          range.setEnd(caret.offsetNode, caret.offset);
          const prefix = container
            ? /^\s*(?:#{1,6}|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/.exec(raw)?.[0]
                .length || 0
            : 0;
          offset = Math.min(raw.length, prefix + range.toString().length);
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
function writingBlock(text: string) {
  const name = [...text.matchAll(/%% begin (.+?) %%[\s\S]*?%% end \1 %%/g)].at(-1)?.[1];
  return { begin: "%% begin " + name + " %%", end: "%% end " + name + " %%" };
}
function writeHere() {
  const text = view.state.doc.toString(),
    { begin, end } = writingBlock(text),
    start = text.indexOf(begin);
  if (start < 0) return;
  const at = start + begin.length,
    close = text.indexOf(end, at);
  if (close < 0) return;
  const space = text.slice(at, close);
  if (!space.trim() && !space.includes("\n\n")) {
    view.dispatch({
      changes: { from: at, to: close, insert: "\n\n" },
      annotations: isolateHistory.of("full"),
    });
  }
  focus(at + (view.state.doc.sliceString(at, at + 1) === "\n" ? 1 : 0));
}
class WritingPrompt extends WidgetType {
  toDOM() {
    const button = document.createElement("button");
    button.className = "writing";
    button.textContent = "Write personal notes…";
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = writeHere;
    return button;
  }
}
function decorate(s: EditorState) {
  if (!live) return Decoration.none;
  const ranges = [],
    sel = s.selection.main;
  const text = s.doc.toString();
  const { begin } = writingBlock(text);
  const empty = [...text.matchAll(/%% begin (.+?) %%\s*%% end \1 %%/g)].find(m=>m[0].startsWith(begin));
  if (
    empty &&
    active &&
    sel.empty &&
    sel.from === empty.index + begin.length + 1 &&
    s.doc.lineAt(sel.from).length === 0
  ) {
    ranges.push(Decoration.line({ class: "protected-empty" }).range(sel.from));
  }
  for (const b of blocks(text)) {
    if (
      empty &&
      b.from === empty.index &&
      b.kind === "comment" &&
      !(
        active &&
        sel.from <= empty.index + empty[0].length &&
        sel.to >= empty.index
      )
    ) {
      ranges.push(
        Decoration.replace({ block: true, widget: new WritingPrompt() }).range(
          b.from,
          b.to,
        ),
      );
      continue;
    }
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
            action("save");
            return true;
          },
        },
        {
          key: "Mod-s",
          run: () => {
            action("save");
            return true;
          },
        },
        ...markdownKeymap,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      markdown({ addKeymap: false }),
      EditorView.lineWrapping,
      field,
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !applying) {
          notice("");
          action("edit", u.state.doc.toString());
        }
      }),
      EditorView.domEventHandlers({
        blur: () => {
          action("save");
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
select.onchange = () => action("choose", select.value);
for (const id of [
  "open",
  "tab",
  "scan",
  "reload",
  "overwrite",
  "create",
  "refresh",
])
  el("#" + id).onclick = () => action(id);
el("#mode").onclick = () => {
  live = !live;
  el("#mode").textContent = live ? "Live" : "Source";
  view.dispatch({ effects: refresh.of() });
};
el("#rescan").onclick = () => action("scan");
function notice(message: string, canUndo = false) {
  el("#notice span").textContent = message;
  el("#undo").hidden = !canUndo;
  el("#notice").hidden = !message;
}
el("#dismiss").onclick = () => notice("");
el("#undo").onclick = () => {
  undo(view);
  view.focus();
};
let enabled = false,
  busy = false;
function controls() {
  (el("#create") as HTMLButtonElement).disabled = busy || !enabled;
  (el("#refresh") as HTMLButtonElement).disabled = busy;
}
// Keep a small history of reading positions without retaining note contents.
const positions = new Map<string, ReturnType<EditorView["scrollSnapshot"]>>();
const editor = {
  tab() {
    el("#tab").hidden = true;
  },
  theme(value: string) {
    document.documentElement.dataset.theme = value;
  },
  busy(value: boolean) {
    busy = value;
    controls();
  },
  badge(value: boolean) {
    el("#refresh").classList.toggle("updated", value);
    el("#refresh").title =
      "Sync from Zotero" + (value ? " · Updates available" : "");
  },
  apply(text: string) {
    const old = view.state.doc.toString(),
      next = text.replace(/\r\n/g, "\n");
    const pos = view.state.selection.main.head;
    const { begin, end } = writingBlock(old);
    const start = old.indexOf(begin),
      dest = next.indexOf(begin);
    const inside =
      start >= 0 && dest >= 0 &&
      pos >= start + begin.length &&
      pos <= old.indexOf(end, start);
    const anchor = inside ? dest + (pos - start) : Math.min(pos, next.length);
    assets.clear();
    view.dispatch({
      changes: { from: 0, to: old.length, insert: next },
      selection: { anchor },
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
    view.focus();
  },
  empty(key: string, root: string, summary: string) {
    el("#children").textContent = summary;
    enabled = !!key && !!root;
    controls();
    el("#cite").textContent = key || "(no citation key)";
    el("#vault").textContent =
      root || "Set the vault folder in MarkDB-Connect, then rescan.";
    el("#empty").hidden = false;
  },
  load(paths: string[], file: string, text: string) {
    const same = file === path && !!file,
      top = view.scrollDOM.scrollTop;
    active = same && active;
    if (!same) {
      folds.clear();
      if (path) {
        positions.delete(path);
        positions.set(path, view.scrollSnapshot());
        if (positions.size > 32)
          positions.delete(positions.keys().next().value!);
      }
    }
    assets.clear();
    path = file;
    select.replaceChildren(
      ...noteOptions(paths, file).map(({ label, value, selected, disabled }) =>
        Object.assign(new Option(label, value, false, selected), {
          disabled,
        }),
      ),
    );
    select.title = file || select.options[0].text;
    notice("");
    el("#refresh").hidden = !file;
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
        same
          ? Math.min(
              view.state.selection.main.head,
              text.replace(/\r\n/g, "\n").length,
            )
          : 0,
      ),
    );
    const snapshot = !same && positions.get(file);
    if (snapshot) view.dispatch({ effects: snapshot });
    else view.scrollDOM.scrollTop = same ? top : 0;
  },
  status(msg: string, conflict = false) {
    el("#status").dataset.state = msg;
    el("#status").textContent = msg;
    el("#status").title = msg;
    el("aside").hidden = !conflict;
  },
};
const text = () => view.state.doc.toString();
// Local inspection and cursor control for the standalone browser harness.
Object.assign(window, { editor: { text, focus } });

window.addEventListener(
  "message",
  (event: MessageEvent<ToEditor & { channel: string }>) => {
    if (!fromPeer(event, window.parent, token, "")) return;
    const m = event.data;
    switch (m.type) {
      case "ping":
        return send({ type: "ready" });
      case "tab":
        return editor.tab();
      case "theme":
        return editor.theme(m.value);
      case "load":
        docID = m.docID;
        editor.load(m.paths, m.file, m.text);
        return send({ type: "loaded", docID });
      case "status":
        return editor.status(m.message, m.conflict);
      case "empty":
        return editor.empty(m.key, m.root, m.summary);
      case "notice":
        return notice(m.message, m.canUndo);
      case "busy":
        return editor.busy(m.value);
      case "badge":
        return editor.badge(m.value);
      case "apply":
        // The host already tracks the refreshed text, including original EOLs.
        applying = true;
        try {
          editor.apply(m.text);
        } finally {
          applying = false;
        }
        return;
      case "writeHere":
        return writeHere();
      case "assetResult":
        return requests.get(m.id)?.(m.src);
      case "rpc": {
        const { id } = m;
        try {
          const result = m.method === "markdown" ? toMarkdown(m.html) : text();
          send({ type: "rpcResult", id, result });
        } catch (e) {
          send({ type: "rpcResult", id, result: "", error: String(e) });
        }
      }
    }
  },
);
send({ type: "ready" });
