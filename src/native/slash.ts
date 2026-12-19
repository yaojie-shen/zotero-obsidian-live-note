import { paintIcon, types } from "./presentation";
import { msg } from "./locale";
import type { Enabled } from "./input";
import {
  available,
  typeCommand,
  type Command,
  completionPrefix,
  runCommand,
  slashBoundary,
} from "./slash-commands";

type Point = { view: any; from: number; to: number; math: any };

export function slashMenu(
  doc: Document,
  current: () => Point | undefined,
  enabled: Enabled,
  configured: () => boolean,
  changed: () => void,
  log: (text: string) => void,
) {
  const w = doc.defaultView!;
  const panel = doc.createElement("div"),
    list = doc.createElement("section");
  panel.className = "olv-menu olv-slash";
  list.id = "olv-slash-commands";
  list.setAttribute("role", "listbox");
  const hints = doc.createElement("footer");
  hints.textContent = msg("↑ ↓ Move   ↵ Apply   Esc Cancel");
  panel.appendChild(list);
  panel.appendChild(hints);
  panel.onmousedown = (e) => e.preventDefault();
  let start = 0,
    end = 0,
    index = 0;
  let model: any;
  let items: Command[] = [];
  let main: Command[] | undefined;

  let commit: object | undefined;
  let owner: HTMLElement | undefined;
  function hide() {
    if (owner?.getAttribute("aria-controls") === list.id) {
      owner.removeAttribute("aria-controls");
      if (
        owner.getAttribute("aria-activedescendant")?.startsWith(list.id + "-")
      )
        owner.removeAttribute("aria-activedescendant");
    }
    owner = undefined;
    panel.remove();
  }
  function close() {
    commit = undefined;
    start = end = 0;
    main = undefined;
    model = undefined;
    hide();
  }
  function valid(p?: Point): p is Point {
    if (!p || p.math || p.from !== p.to) return false;
    const { selection, schema, storedMarks } = p.view.state;
    const { $from } = selection;
    return (
      ["paragraph", "heading"].includes($from.parent.type.name) &&
      !schema.marks.link.isInSet(storedMarks || $from.marks())
    );
  }
  // Only beforeinput can start a session. Looking backwards on every
  // selection change would reopen cancelled, pasted or restored queries.
  function typing(p: Point, e: InputEvent) {
    if (start && !matches(p)) close();
    if (e.inputType === "deleteContentBackward") return;
    if (e.inputType !== "insertText") return close();
    // Bypass snippets until the editor inserts the text. The next input
    // event closes the menu if the query contains non-ASCII letters.
    if (start && e.data && /^[\p{L}\p{M}\d]+$/u.test(e.data)) return true;
    if (start) close();
    if (
      e.data === "/" &&
      valid(p) &&
      slashBoundary(
        completionPrefix(p.view.state.selection.$from),
        p.view.state.selection.$from.nodeBefore?.type.name === "hardBreak",
      )
    ) {
      start = p.from;
      return true;
    }
  }
  function position(p: Point) {
    const r = p.view.coordsAtPos(p.from);
    const area = p.view.dom.closest(".editor-core").getBoundingClientRect();
    const top = Math.max(0, area.top),
      bottom = Math.min(w.innerHeight, area.bottom);
    if (r.bottom < top || r.top > bottom || r.left < 0 || r.left > w.innerWidth)
      return close();
    const below = bottom - r.bottom,
      above = r.top - top;
    const up = below < 350 && above > below;
    const height = Math.min(340, (up ? above : below) - 10);
    if (height < 40) return close();
    const previousHeight = list.clientHeight;
    const flip = (panel.style.top === "auto") !== up;
    const compact = height < 260;
    hints.hidden = height < 218;
    panel.classList.toggle("olv-compact", compact);
    const row = (list.firstElementChild as HTMLElement)?.offsetHeight;
    const chrome = 12 + (hints.hidden ? 0 : hints.offsetHeight);
    const rows = row ? Math.floor((height - chrome) / row) : 0;
    Object.assign(panel.style, {
      left:
        Math.max(6, Math.min(r.left, w.innerWidth - panel.offsetWidth - 6)) +
        "px",
      top: up ? "auto" : r.bottom + 4 + "px",
      bottom: up ? w.innerHeight - r.top + 4 + "px" : "auto",
      maxHeight: (rows > 0 ? rows * row + chrome : height) + "px",
    });
    if (items.length && (flip || previousHeight !== list.clientHeight))
      reveal();
  }
  function reveal() {
    const row = list.children[index] as HTMLElement;
    const delta = row.offsetTop - list.scrollTop;
    if (delta < 0) list.scrollTop += delta;
    else if (delta + row.offsetHeight > list.clientHeight)
      list.scrollTop += delta + row.offsetHeight - list.clientHeight;
  }
  function activate(i: number, scroll = false) {
    list.children[index]?.setAttribute("aria-selected", "false");
    index = i;
    const row = list.children[index] as HTMLElement;
    row.setAttribute("aria-selected", "true");
    owner?.setAttribute("aria-activedescendant", row.id);
    if (scroll) reveal();
  }
  function matches(p?: Point): p is Point {
    return valid(p) && end === p.from && model === p.view.state.doc;
  }
  function choose(item: Command) {
    try {
      const p = current();
      const a = start;
      if (!start || !matches(p) || !items.includes(item)) return close();
      close();
      runCommand(p.view, a, item, w);
      changed();
    } catch (e) {
      close();
      log("slash: " + e);
    }
  }
  // Gecko can dispatch compositionend before ProseMirror clears its flag.
  // Committed input wins. Otherwise retry once at the same DOM caret.
  function resume(view: any) {
    if (!start) return;
    const token = (commit = {});
    const selection = doc.getSelection();
    const node = selection?.focusNode,
      offset = selection?.focusOffset;
    const retry = () => {
      if (commit !== token) return;
      const now = doc.getSelection();
      if (node !== now?.focusNode || offset !== now?.focusOffset)
        return close();
      update();
    };
    void Promise.resolve().then(() => {
      if (commit !== token) return;
      if (view?.composing) w.requestAnimationFrame(retry);
      else update();
    });
  }
  function update() {
    commit = undefined;
    if (!start) return;
    try {
      const p = current();
      if (!valid(p)) return close();
      const results = available(p.view.state, start, enabled, configured());
      if (!results) return close();
      end = p.from;
      model = p.view.state.doc;
      main = undefined;
      render(p, results);
    } catch (e) {
      close();
      log("slash: " + e);
    }
  }
  function render(p: Point, results: Command[], selected = 0) {
    items = results;
    list.setAttribute(
      "aria-label",
      msg(main ? "Choose type" : "Note commands"),
    );
    // Keyboard focus stays in the native editor. Leave an existing
    // relationship with another popup alone.
    const editor = p.view.dom as HTMLElement;
    if (
      !editor.hasAttribute("aria-controls") &&
      !editor.hasAttribute("aria-activedescendant")
    ) {
      owner = editor;
      owner.setAttribute("aria-controls", list.id);
    }
    list.replaceChildren();
    items.forEach((item, i) => {
      const [id, label, icon] = item;
      const row = doc.createElement("span"),
        symbol = doc.createElement("b");
      row.dataset.command = id;
      row.id = list.id + (main ? "-type-" : "-command-") + i;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      symbol.setAttribute("aria-hidden", "true");
      symbol.textContent = icon;
      if (id === "callout") {
        paintIcon(symbol, item[4] ?? "note");
        row.append(symbol, item[4] ? label : msg(label));
        if (!item[4]) {
          row.setAttribute("aria-haspopup", "listbox");
          row.setAttribute("aria-keyshortcuts", "ArrowRight");
          row.setAttribute("aria-description", msg("Choose type") + " (→)");
          const more = doc.createElement("strong");
          more.textContent = "›";
          more.title = msg("Choose type") + " (→)";
          more.onclick = (e) => {
            e.stopPropagation();
            expand();
          };
          row.append(more);
        } else if (!main) {
          const hint = doc.createElement("em");
          hint.textContent = msg("Callout");
          row.append(hint);
        }
      } else row.append(symbol, msg(label));
      row.onmousemove = () => activate(i);
      row.onclick = () => choose(item);
      list.append(row);
    });
    if (!items.length) {
      list.textContent = msg("No matching commands");
      owner?.removeAttribute("aria-activedescendant");
    }
    list.scrollTop = 0;
    if (items.length) activate(selected);
    if (!panel.isConnected) doc.body.append(panel);
    position(p);
    if (selected) reveal();
  }
  function expand() {
    const p = current();
    if (!matches(p)) return close();
    main = items;
    render(p, types.map(typeCommand));
  }
  function key(p: Point, e: KeyboardEvent) {
    if (!start) return;
    if (!panel.isConnected) return close();
    if (!matches(p)) return close();
    if (e.key === "Escape") {
      close();
      return true;
    }
    if (!e.shiftKey && items.length) {
      if (
        e.key === "ArrowRight" &&
        items[index][0] === "callout" &&
        !items[index][4]
      ) {
        expand();
        return true;
      }
      if (e.key === "ArrowLeft" && main) {
        const rows = main;
        main = undefined;
        render(
          p,
          rows,
          rows.findIndex((item) => item[0] === "callout"),
        );
        return true;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        activate(
          (index + items.length + (e.key === "ArrowDown" ? 1 : -1)) %
            items.length,
          true,
        );
        return true;
      }
      if (e.key === "Enter") {
        choose(items[index]);
        return true;
      }
    }
    if (/^(Arrow|Tab|Enter|Home|End|Page|Delete)/.test(e.key)) close();
  }
  function reposition(e?: Event) {
    if (!panel.isConnected || e?.target === list) return;
    const p = current();
    if (matches(p)) position(p);
    else close();
  }
  return {
    typing,
    key,
    close,
    reposition,
    update,
    resume,
    suspend() {
      commit = undefined;
      hide();
    },
    outside: (e: Event) => {
      if (!panel.contains(e.target as Node)) close();
    },
  };
}
