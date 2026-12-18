import { bindCalloutInput } from "../src/native/callout-input";
import { expect, test, vi } from "vitest";
import { header, change, apply, remove } from "../src/native/callout";
import { toMarkdown } from "../src/core/markdown";

function quote(text: string, marks: string[] = [], hardBreak = false) {
  const runs: any[] = [
    {
      type: { name: "text" },
      marks,
      isText: true,
      nodeSize: text.length,
      text,
    },
  ];
  if (hardBreak)
    runs.push(
      { type: { name: "hardBreak" }, nodeSize: 1 },
      { type: { name: "math_inline" }, nodeSize: 7 },
    );
  const size = text.length + (hardBreak ? 8 : 0);
  const p = {
    type: { name: "paragraph" },
    nodeSize: size + 2,
    firstChild: runs[0],
    childCount: runs.length,
    child: (i: number) => runs[i],
    content: { size },
    textBetween: (from: number, to: number) => text.slice(from, to),
  };
  return {
    type: { name: "blockquote" },
    firstChild: p,
    nodeSize: p.nodeSize + 2,
  };
}

test("measure real offsets before a hard break and keep marked source editable", () => {
  expect(header(quote("[!note] Title", ["strong"]), 8)).toBeUndefined();
  expect(header(quote("[!note]Title"), 8)).toBeUndefined();
  expect(header(quote("[!tldr]- 中文", [], true), 8)).toMatchObject({
    start: 10,
    title: 19,
    end: 21,
    label: "中文",
    id: "tldr",
    fold: "-",
  });
  expect(header(quote("[!tip]"), 0)).toMatchObject({
    title: 8,
    end: 8,
    label: "",
  });
});

test("change only the prefix and map both ends of a reverse range", () => {
  const tr = {
    replaceWith: vi.fn(),
    setSelection: vi.fn(),
    setMeta: vi.fn().mockReturnThis(),
    doc: {},
  };
  const selection = {
    $cursor: null,
    anchor: 45,
    head: 16,
    constructor: { create: vi.fn() },
  };
  const view = {
    state: { selection, schema: { text: (text: string) => text }, tr },
    dispatch: vi.fn(),
  };
  change(view, header(quote("[!tip]+ My title"), 2)!, "warning");
  expect(tr.replaceWith).toHaveBeenCalledWith(4, 11, "[!warning]+");
  expect(selection.constructor.create).toHaveBeenCalledWith(tr.doc, 49, 20);
  expect(tr.setMeta).toHaveBeenCalledWith("closeHistory$", true);
  expect(tr.replaceWith).toHaveBeenCalledOnce();
});
test("history is closed before and immediately after a user action", () => {
  const close = { setMeta: vi.fn().mockReturnThis() },
    tr = { ...close, setMeta: vi.fn().mockReturnThis() };
  const view = { state: { tr: close }, dispatch: vi.fn() };
  apply(view, tr);
  expect(view.dispatch.mock.calls).toEqual([[tr], [close]]);
  expect(close.setMeta).toHaveBeenCalledWith("closeHistory$", true);
});

test("empty native titles export without placeholders, including nested blocks", () => {
  expect(
    toMarkdown(
      "<blockquote><p>[!warning]- </p><blockquote><p>[!note] </p><p>Body</p></blockquote></blockquote>",
    ),
  ).toMatch(/^> \[!warning\]-\s*\n>.*\n> > \[!note\][\s\S]*> > Body$/);
});

function input(source: string, body = false) {
  const parent = quote(source);
  const paragraph = parent.firstChild;
  const listeners = new Map();
  const position = 2 + source.length;
  const cursor = {
    parent: paragraph,
    nodeBefore: paragraph.firstChild,
    depth: 2,
    start: () => 2,
    end: () => position,
    index: () => 0,
    node: () => parent,
    before: () => 0,
  };
  const selection = {
    head: position,
    $cursor: cursor,
    $head: cursor,
    empty: true,
    constructor: { create: (_doc: any, pos: number) => pos },
  };
  const tr = {
    setSelection: vi.fn().mockReturnThis(),
    scrollIntoView: vi.fn().mockReturnThis(),
    split: vi.fn().mockReturnThis(),
    setMeta: vi.fn().mockReturnThis(),
    insertText: vi.fn().mockReturnThis(),
  };
  const view = {
    state: { selection, tr, schema: { nodes: { paragraph: paragraph.type } } },
    domObserver: { flush: vi.fn() },
    editable: true,
    dispatch: vi.fn(),
  };
  Object.assign(parent, { childCount: body ? 2 : 1, child: () => paragraph });
  const doc = {
    defaultView: {
      wrappedJSObject: { _currentEditorInstance: { _editorCore: { view } } },
    },
    activeElement: { classList: { contains: () => true } },
    addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  const clean = bindCalloutInput(doc as any, (error) => {
    throw Error(error);
  });
  const event = (type: string, data: any) =>
    listeners.get(type)?.({
      cancelable: true,
      target: doc.activeElement,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn(),
      ...data,
    });
  return { event, clean, view, tr, position, listeners, doc };
}

test("title Enter reuses the first body paragraph or splits exactly once", () => {
  for (const existing of [false, true]) {
    const { event, tr, position, clean, listeners } = input(
      "[!note] Title",
      existing,
    );
    event("keydown", { key: "Enter" });
    expect(tr.split).toHaveBeenCalledTimes(existing ? 0 : 1);
    expect(tr.setSelection).toHaveBeenCalledWith(position + 2);
    clean();
    expect(listeners.size).toBe(0);
  }
});
test("modified keys, Shift+Enter, composition and handled events stay native", () => {
  const { event, view } = input("[!tip] Title");
  for (const k of [
    "shiftKey",
    "ctrlKey",
    "metaKey",
    "altKey",
    "isComposing",
    "defaultPrevented",
  ])
    event("keydown", { key: "Enter", [k]: true });
  event("keydown", { key: "Enter", keyCode: 229 });
  expect(view.dispatch).not.toHaveBeenCalled();
});
test("an empty legacy title accepts natural text and preserves manual fold signs", () => {
  const { event, tr } = input("[!tip]");
  for (const data of ["+", "-", " "])
    event("beforeinput", { inputType: "insertText", data });
  expect(tr.insertText).not.toHaveBeenCalled();
  event("beforeinput", { inputType: "insertText", data: "T" });
  expect(tr.insertText).toHaveBeenCalledWith(" T");
});

test("the title and completed links share the visible task caret geometry", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync("addon/chrome/content/native.css", "utf8");
  expect(css).toContain(
    ":where(.olv-task, .olv-callout) .olv-wiki + .olv-syntax[data-start],",
  );
  expect(css).toMatch(
    /\.olv-title \.olv-marker,\s*\.primary-editor \.olv-task > p:first-child \.olv-marker\s*\{[^}]*font-size: inherit/,
  );
});

test("Left returns a real native math selection at the preceding boundary", () => {
  const { view, tr, event } = input("[!tip] ");
  const equation = { from: 1, node: { type: { name: "math_display" } } };
  const s = view.state.selection;
  Object.assign(s.constructor, { near: () => equation });
  Object.assign(s.$head, { before: () => 4, start: () => 6 });
  Object.assign(s, { head: 13 });
  Object.assign(view.state, { doc: { resolve: () => ({}) } });
  event("keydown", { key: "ArrowLeft" });
  expect(tr.setSelection).toHaveBeenCalledWith(equation);
});
test("a reverse title range collapses at the start rather than crossing the quote", () => {
  const { view, event, tr } = input("[!tip] Title");
  const s = view.state.selection;
  Object.assign(s.constructor, {
    near: () => ({ from: -1, head: -1, $cursor: {} }),
  });
  Object.assign(s, {
    empty: false,
    head: 9,
    anchor: 14,
    from: 9,
    to: 14,
    $cursor: null,
  });
  Object.assign(view.state, { doc: { resolve: () => ({}) } });
  event("keydown", { key: "ArrowLeft" });
  expect(tr.setSelection).toHaveBeenCalledWith(9);
});
test("composition updates never dispatch a separator into a bare title", () => {
  const { view, event } = input("[!note]");
  event("compositionupdate", { data: "preedit" });
  expect(view.dispatch).not.toHaveBeenCalled();
});
test("the title Enter key lets the native formula keymap provide the transaction", () => {
  vi.stubGlobal("into", () => ({ wrappedJSObject: {} }));
  vi.stubGlobal("expose", (fn: Function) => fn);
  try {
    const { view, event, tr, position } = input("[!tip] $x+y$", true);
    const math = { type: { name: "math_inline" } };
    Object.assign(view.state.schema.nodes, { math_inline: math.type });
    const converted = {
      ...tr,
      selection: { $head: { nodeBefore: math }, head: position },
      docChanged: true,
      before: undefined,
    };
    const key = vi.fn((editor) => {
      editor.dispatch(converted);
      return false;
    });
    Object.assign(view.state, {
      plugins: [
        { spec: { isInputRules: true } },
        { props: { handleKeyDown: key } },
      ],
    });
    event("keydown", { key: "Enter" });
    expect(key).toHaveBeenCalledOnce();
    expect(tr.setSelection).toHaveBeenCalledWith(position + 2);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each(["cancel", "commit", "disable", "moved", "replaced"])(
  "bare title preedit isolation on %s",
  (outcome) => {
    const { view, event, tr, doc, clean } = input("[!note]");
    const label = { hidden: false };
    const collapseToStart = vi.fn();
    const start = vi.fn(),
      stop = vi.fn();
    Object.assign(view.domObserver, { start, stop });
    Object.assign(view, {
      dom: doc.activeElement,
      docView: { markDirty: vi.fn() },
      nodeDOM: () => ({
        querySelector: () => label,
        querySelectorAll: () => [{}],
      }),
    });
    Object.assign(doc, {
      getSelection: () => ({
        removeAllRanges: vi.fn(),
        addRange: vi.fn(),
        isCollapsed: false,
        collapseToStart,
      }),
      createRange: () => ({ setStartAfter: vi.fn(), collapse: vi.fn() }),
    });
    event("compositionstart", {});
    expect(stop).toHaveBeenCalledOnce();
    expect(label.hidden).toBe(true);
    expect(view.dispatch).not.toHaveBeenCalled();
    if (outcome === "moved")
      Object.assign(view.state.selection, { head: 2, anchor: 5, empty: false });
    event("beforeinput", {
      inputType: "insertCompositionText",
      isComposing: true,
      cancelable: false,
    });
    expect(collapseToStart).toHaveBeenCalledTimes(outcome === "moved" ? 1 : 0);
    if (outcome === "replaced") Object.assign(view.state, { doc: {} });
    if (outcome === "disable") clean();
    else event("compositionend", { data: outcome === "cancel" ? "" : "尝试" });
    expect(start).toHaveBeenCalledOnce();
    expect(label.hidden).toBe(false);
    if (outcome === "moved" || outcome === "commit") {
      expect(tr.insertText).toHaveBeenCalledExactlyOnceWith(" 尝试", 9, 9);
      expect(tr.setMeta).toHaveBeenCalledWith("closeHistory$", true);
    } else expect(view.dispatch).not.toHaveBeenCalled();
  },
);

test("a range starting inside a marker is clipped to the visible title", () => {
  const { view, event, tr } = input("[!tip] Title");
  const selection = view.state.selection;
  Object.assign(selection, {
    empty: false,
    head: 3,
    anchor: 13,
    $cursor: null,
    $anchor: { ...selection.$head, pos: 13 },
    $head: { ...selection.$head, pos: 3 },
  });
  const create = vi.fn();
  Object.assign(selection.constructor, { create });
  event("selectionchange", {});
  expect(create).toHaveBeenCalledWith(undefined, 13, 9);
  expect(tr.setSelection).toHaveBeenCalledOnce();
});

test.each([
  [3, 17, 7],
  [3, 10, 7],
  [7, 17, 7],
  [20, 17, null],
  [31, 17, 7],
])(
  "Shift+Left at a title edge keeps the anchor (%i → %i)",
  (anchor, head, expected) => {
    const { view, event, tr } = input("[!tip] Title");
    const s = view.state.selection;
    const create = vi.fn();
    Object.assign(s.constructor, { create, findFrom: () => ({ head: 7 }) });
    Object.assign(s, {
      anchor,
      head,
      empty: false,
      $cursor: null,
      $anchor: { pos: anchor, depth: 1 },
      $head: {
        ...s.$head,
        pos: head,
        before: () => 8,
        start: () => 10,
        end: () => 22,
      },
    });
    Object.assign(view.state, { doc: { resolve: () => ({}) } });
    const preventDefault = vi.fn();
    event("keydown", { key: "ArrowLeft", shiftKey: true, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    if (expected === null) expect(view.dispatch).not.toHaveBeenCalled();
    else
      expect(create).toHaveBeenCalledExactlyOnceWith(
        undefined,
        anchor,
        expected,
      );
    expect(tr.setMeta).not.toHaveBeenCalled();
  },
);

test("Shift+Right keeps an incoming range out of a partial marker", () => {
  const { view, event } = input("[!tip] Title");
  const s = view.state.selection;
  const create = vi.fn();
  Object.assign(s.constructor, { create });
  Object.assign(s, {
    anchor: 3,
    head: 10,
    empty: false,
    $cursor: null,
    $anchor: { pos: 3, depth: 1 },
    $head: { ...s.$head, pos: 10, before: () => 8, start: () => 10 },
  });
  event("keydown", { key: "ArrowRight", shiftKey: true });
  expect(create).toHaveBeenCalledExactlyOnceWith(undefined, 3, 17);
});

test.each([
  ["[!tip]", " Title"],
  ["[!tip]-", "　", " Title"],
  ["[!tip]+ ", "\t", "　Title"],
  ["[!tip]", "　"],
])("the editable title begins after every separator run in %j", (...parts) => {
  const source = parts.join("");
  const q = quote(source);
  const runs = parts.map((text, i) => ({
    ...q.firstChild.firstChild,
    text,
    nodeSize: text.length,
    marks: i ? ["strong"] : [],
  }));
  Object.assign(q.firstChild, {
    firstChild: runs[0],
    childCount: runs.length,
    child: (i: number) => runs[i],
  });
  const h = header(q, 5)!;
  expect(h.title).toBe(7 + source.replace(/Title$/, "").length);
  expect(h.label).toBe(source.endsWith("Title") ? "Title" : "");
});

test.each(["title", "body"])(
  "Unwrap refuses a literal %s only at the start of a parent quote",
  (where) => {
    const literal = "[!tip]- Literal";
    const child = quote(
      "[!warning]" + (where === "title" ? " " + literal : ""),
    );
    const h = header(child, 4)!;
    const promoted = quote(literal).firstChild;
    const body = { firstChild: promoted, size: promoted.nodeSize };
    Object.assign(h.node, { content: { cut: () => body } });
    Object.assign(h.p.content, {
      cut: () => ({ size: where === "title" ? literal.length : 0 }),
    });
    Object.assign(h.p, {
      copy: () => ({
        content: { constructor: { from: () => ({ append: () => body }) } },
      }),
    });
    for (const [name, index, allowed] of [
      ["blockquote", 0, false],
      ["blockquote", 1, true],
      ["doc", 0, true],
    ] as const) {
      const canReplace = vi.fn(() => false);
      const tr = {
        doc: {
          resolve: () => ({
            parent: { type: { name }, canReplace },
            index: () => index,
          }),
        },
        replaceWith: vi.fn(),
      };
      const view = { state: { tr }, dispatch: vi.fn() };
      remove(view, h, false);
      expect(canReplace).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(tr.replaceWith).not.toHaveBeenCalled();
      expect(view.dispatch).not.toHaveBeenCalled();
    }
  },
);

test("preedit at a styled separator uses the visible DOM endpoint", () => {
  const { view, event, doc } = input("[!tip] Title");
  Object.assign(view.state.selection, { head: 9 });
  const visible = { nodeType: 3 };
  const domAtPos = vi.fn(() => ({ node: visible, offset: 0 }));
  const collapse = vi.fn();
  Object.assign(view, { domAtPos });
  Object.assign(doc, {
    getSelection: () => ({
      focusNode: {
        parentElement: {
          classList: { contains: (s: string) => s === "olv-marker" },
        },
      },
      collapse,
    }),
  });
  event("compositionstart", {});
  expect(domAtPos).toHaveBeenCalledWith(9, 1);
  expect(collapse).toHaveBeenCalledWith(visible, 0);
  expect(view.dispatch).not.toHaveBeenCalled();
});
