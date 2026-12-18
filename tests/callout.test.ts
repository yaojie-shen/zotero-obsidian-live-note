import { bindCalloutInput } from "../src/native/callout-input";
import { expect, test, vi } from "vitest";
import { header, change, apply } from "../src/native/callout";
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
    listeners.get(type)({
      cancelable: true,
      target: doc.activeElement,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn(),
      ...data,
    });
  return { event, clean, view, tr, position, listeners };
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
