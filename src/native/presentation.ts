import { firstLine, header } from "./callout";
import { taskMarker } from "../core/markers";
import { msg } from "./locale";
import type { Enabled } from "./input";

declare function into(value: object, w: any): any;

// Original 24-unit paths. Only these constants enter the SVG masks.
const icons = {
  todo: "M6 3H18Q21 3 21 6V18Q21 21 18 21H6Q3 21 3 18V6Q3 3 6 3Z",
  partial: "M4 4H20V20H4ZM4 20L20 4M9 20L20 9M14 20L20 14M18 20L20 18",
  done: "M3 12L9 18L21 5",
  canceled: "M4 12H20",
  forwarded: "M3 12H20M13 5L20 12L13 19",
  schedule: "M4 6H20V21H4ZM4 10H20M8 3V7M16 3V7M8 15H11",
  question: "M8 8C8 2 17 2 17 8C17 12 12 11 12 15M12 19V20",
  warning: "M12 3L22 21H2ZM12 9V14M12 17V17.3",
  star: "M12 2L15 9L22 10L17 15L18.5 22L12 18L5.5 22L7 15L2 10L9 9Z",
  quote: "M4 6H10V12Q10 17 5 18L8 12H4ZM14 6H20V12Q20 17 15 18L18 12H14Z",
  location:
    "M12 22Q4 14 4 10A8 8 0 1 1 20 10Q20 14 12 22ZM9 10A3 3 0 1 0 15 10A3 3 0 1 0 9 10",
  bookmark: "M6 3H18V22L12 19L6 22Z",
  info: "M2 12A10 10 0 1 0 22 12A10 10 0 1 0 2 12M12 7V7.5M10 11H12V17M10 17H14",
  savings: "M17 6C7 1 3 11 12 12C21 13 17 23 7 18M12 2V22",
  idea: "M9 17C9 14 5 13 5 9A7 7 0 1 1 19 9C19 13 15 14 15 17ZM10 21H14",
  plus: "M3 12H21M12 3V21",
  fire: "M12 22Q1 21 5 10L8 13Q12 8 11 2Q27 17 12 22Z",
  key: "M13 11A6 6 0 1 1 16 14L13 17H10V20L8 22H2V20Z M17 7H17.5",
  win: "M6 3H18V9A6 6 0 0 1 6 9ZM6 6H2Q2 12 7 12M18 6H22Q22 12 17 12M12 15V21M7 21H17",
  up: "M12 21V3M4 11L12 3L20 11",
  down: "M12 3V21M4 13L12 21L20 13",
  note: "M4 16L17 3L21 7L8 20L3 21ZM14 6L18 10",
  abstract:
    "M9 5H6Q4 5 4 7V20Q4 22 6 22H18Q20 22 20 20V7Q20 5 18 5H15M9 3H15V7H9ZM8 12H8.3M11.5 12H16M8 17H8.3M11.5 17H16",
  tip: "M14 2L4 14H11L10 22L20 10H13Z",
  failure: "M5 5L19 19M19 5L5 19",
  danger: "M2 12A10 10 0 1 0 22 12A10 10 0 1 0 2 12M12 6V13M12 17V17.2",
  bug: "M7 11A5 5 0 0 1 17 11V16A5 5 0 0 1 7 16ZM9 6L7 3M15 6L17 3M3 8L7 11H17L21 8M3 15H7M17 15H21M3 21L7 18M17 18L21 21M12 15V20",
  example: "M4 5H5M9 5H20M4 12H5M9 12H20M4 19H5M9 19H20",
};
type Icon = keyof typeof icons;
type Style = [Icon, string];
const tasks: Record<string, Style> = {
  " ": ["todo", "gray"],
  "/": ["partial", "blue"],
  x: ["done", "green"],
  "-": ["canceled", "gray"],
  ">": ["forwarded", "blue"],
  "<": ["schedule", "blue"],
  "?": ["question", "amber"],
  "!": ["warning", "red"],
  "*": ["star", "amber"],
  '"': ["quote", "gray"],
  l: ["location", "red"],
  b: ["bookmark", "amber"],
  i: ["info", "blue"],
  S: ["savings", "green"],
  I: ["idea", "amber"],
  p: ["plus", "green"],
  c: ["canceled", "red"],
  f: ["fire", "red"],
  k: ["key", "amber"],
  w: ["win", "amber"],
  u: ["up", "green"],
  d: ["down", "red"],
};
const callouts: Record<string, Style> = {
  note: ["note", "blue"],
  abstract: ["abstract", "teal"],
  info: ["info", "blue"],
  todo: ["todo", "blue"],
  tip: ["tip", "teal"],
  success: ["done", "green"],
  question: ["question", "amber"],
  warning: ["warning", "amber"],
  failure: ["failure", "red"],
  danger: ["danger", "red"],
  bug: ["bug", "red"],
  example: ["example", "violet"],
  quote: ["quote", "gray"],
};
const aliases = new Map(
  Object.entries({
    summary: "abstract",
    tldr: "abstract",
    hint: "tip",
    important: "tip",
    check: "success",
    done: "success",
    help: "question",
    faq: "question",
    caution: "warning",
    attention: "warning",
    fail: "failure",
    missing: "failure",
    error: "danger",
    cite: "quote",
  }),
);
export const types = Object.keys(callouts);
export function canonicalType(id: string) {
  const name = id.toLowerCase();
  return aliases.get(name) ?? name;
}
export function typeName(id: string) {
  const name = id[0].toUpperCase() + id.slice(1).toLowerCase();
  return types.includes(id.toLowerCase()) || aliases.has(id.toLowerCase())
    ? msg(name)
    : name;
}
export function typeQuery(query: string) {
  const q = query.toLowerCase();
  return [...types, ...aliases.keys()].filter((id) => id.startsWith(q));
}

export function calloutStyle(type: string) {
  const canonical = canonicalType(type);
  return Object.hasOwn(callouts, canonical)
    ? callouts[canonical]
    : callouts.note;
}
// Static styles share a finite set of original SVG masks across views.
const masks = new Map<Icon, string>();
function mask(icon: Icon) {
  const cached = masks.get(icon);
  if (cached) return cached;
  const fill = icon === "bookmark" || icon === "star" ? "black" : "none";
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="' +
    fill +
    '" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="' +
    icons[icon] +
    '"/></svg>';
  const value =
    '--olv-icon:url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  masks.set(icon, value);
  return value;
}
function attributes([icon, color]: Style) {
  return {
    "data-olv-icon": icon,
    "data-olv-color": color,
    style: mask(icon),
  };
}

export function paintIcon(element: HTMLElement, id: string) {
  const attrs = attributes(calloutStyle(id));
  for (const [key, value] of Object.entries(attrs))
    element.setAttribute(key, value);
  element.classList.add("olv-symbol-icon");
}

function protectedText(node: any) {
  return node.marks.some(
    (m: any) => m.type.name === "code" || m.type.name === "link",
  );
}

// Simple source identifiers in callout prose. Keep the actual text nodes,
// including their delimiters, editable. Leave all other TeX to Zotero.
function symbols(node: any, pos: number, span: Span) {
  node.descendants((child: any, offset: number) => {
    child = child.wrappedJSObject || child;
    if (
      child.type.spec.code ||
      child.type.name.startsWith("math") ||
      child.type.name === "blockquote"
    )
      return false;
    if (!child.isText || protectedText(child)) return;
    for (const m of child.text.matchAll(
      /\\.|`[^`]*`|\[\[[^\]]*\]\]|\$\$|\$([^$\n]*)\$/g,
    )) {
      const body = m[1];
      if (!body || !/^\p{L}(?:_\{[\p{L}\d]+\})?$/u.test(body)) continue;
      const a = pos + 1 + offset + m.index,
        end = a + m[0].length;
      const syntax = (from: number, to: number) =>
        span(from, to, {
          class: "olv-math-syntax",
          "data-olv-offset": String(from),
        });
      syntax(a, a + 1);
      span(a + 1, end - 1, { class: "olv-symbol" });
      if (body.includes("_")) {
        const sub = a + 1 + body.indexOf("_");
        syntax(sub, sub + 2);
        span(sub + 2, end - 2, { class: "olv-subscript" });
        syntax(end - 2, end - 1);
      }
      syntax(end - 1, end);
    }
  });
}
type Span = (a: number, b: number, attrs: object) => void;

export function presentation(
  enabled: Enabled,
  w: any,
  Decoration: any,
  view: any,
) {
  // ProseMirror shares unchanged nodes between document versions. When an
  // edit replaces a quote, its previous node at this position owns the fold.
  const tasksOn = enabled("checkboxes"),
    calloutsOn = enabled("callouts"),
    preview = enabled("preview");
  const folds = new WeakMap<object, { sign: string; expanded: boolean }>();
  return function present(
    node: any,
    pos: number,
    parent: any,
    spans: any,
    span: Span,
    previous: any,
  ) {
    const task = node.type.name === "listItem";
    if (task ? !tasksOn || parent.type.name !== "bulletList" : !calloutsOn)
      return;
    const info = task ? undefined : header(node, pos);
    const p = node.firstChild,
      first = p?.firstChild;
    if (
      !info &&
      (!task ||
        p?.type.name !== "paragraph" ||
        !first?.isText ||
        first.marks.length)
    )
      return;
    const match = task ? taskMarker(firstLine(p).line) : undefined;
    if (!info && (!match || !first.text.startsWith(match[0]))) return;
    const id = info?.id ?? match![1],
      start = pos + 2;
    const attrs = task ? tasks[id === "X" ? "x" : id] : calloutStyle(id);
    spans.push(
      Decoration.node(
        pos,
        pos + node.nodeSize,
        into(
          { class: task ? "olv-task" : "olv-callout", ...attributes(attrs) },
          w,
        ),
      ),
    );
    const marker = info
      ? info.title - start
      : match![0].length +
        /^\s*/.exec(first.text.slice(match![0].length))![0].length;
    // Search and editing can split an inline decoration into many DOM
    // fragments. A widget stays unique and never enters the saved text.
    span(start, start + marker, { class: "olv-marker", spellcheck: "false" });
    if (task) {
      const icon = w.document.createElement("span");
      icon.className = "olv-task-icon";
      icon.title = msg("Click to replace the task marker");
      icon.setAttribute("aria-hidden", "true");
      spans.push(
        Decoration.widget(start, icon, into({ key: "olv-task", side: -1 }, w)),
      );
      return;
    }
    if (!info) return;
    const { fold, label: title } = info,
      lineEnd = info.end - start;
    if (view.editable) {
      const icon = w.document.createElement("button");
      icon.className = "olv-type";
      icon.type = "button";
      icon.title = msg("Change callout") + " · " + typeName(id);
      icon.setAttribute("aria-label", icon.title);
      icon.setAttribute("aria-haspopup", "menu");
      spans.push(
        Decoration.widget(
          start,
          icon,
          into({ key: "olv-type-" + id, side: -1 }, w),
        ),
      );
    }
    if (lineEnd < p.content.size)
      span(start + lineEnd, start + p.content.size, {
        class: "olv-callout-body",
      });

    const fallback = title ? "" : typeName(id);
    if (fallback) {
      const label = w.document.createElement("span");
      label.className = "olv-label";
      label.setAttribute("data-label", fallback);
      label.setAttribute("aria-hidden", "true");
      spans.push(
        // Keep the fallback after the source. Inserting it before the
        // fold button can strand the DOM range when a title is deleted.
        Decoration.widget(
          start + marker,
          label,
          into({ key: "olv-label" + fallback, side: -1 }, w),
        ),
      );
    }
    spans.push(
      Decoration.node(
        pos + 1,
        pos + 1 + p.nodeSize,
        into({ class: "olv-title" }, w),
      ),
    );
    if (preview) symbols(node, pos, span);
    if (fold) {
      const prior =
        folds.get(node) ??
        (previous &&
          pos < previous.content.size &&
          folds.get(previous.nodeAt(pos)));
      // An inserted quote can occupy an older quote's position while
      // the old node still exists further down. Never share live state.
      const state = {
        sign: fold,
        expanded: prior?.sign === fold ? prior.expanded : fold === "+",
      };
      folds.set(node, state);
      const titleEnd = start + lineEnd;
      const touchesBody = () => {
        const { from, to } = view.state.selection;
        return to > titleEnd && from < pos + node.nodeSize - 1;
      };
      if (touchesBody()) state.expanded = true;
      const button = w.document.createElement("button");
      button.type = "button";
      button.className = "olv-fold";
      button.setAttribute(
        "aria-label",
        msg("Toggle callout") + " " + (title || fallback),
      );
      button.setAttribute("aria-expanded", String(state.expanded));
      button.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        // Never retain a selection under a fold. Moving to the end of
        // the title is a selection-only transaction, including for lists
        // and nested quotes. It does not consume a step in undo history.
        if (state.expanded && touchesBody()) {
          const { selection, tr } = view.state;
          const range = Object.getPrototypeOf(selection.constructor).fromJSON(
            tr.doc,
            into({ type: "text", anchor: titleEnd, head: titleEnd }, w),
          );
          view.dispatch(tr.setSelection(range).setMeta("addToHistory", false));
        }
        state.expanded = !state.expanded;
        button.setAttribute("aria-expanded", String(state.expanded));
      };
      // A click changes the button's live ARIA state. A key based on
      // the original attributes would let ProseMirror reuse a stale,
      // collapsed button when search moves back into its body.
      spans.push(Decoration.widget(start, button, into({ side: -1 }, w)));
      return () => !state.expanded && touchesBody();
    }
  };
}
