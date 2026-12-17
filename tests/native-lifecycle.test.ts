import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { mount } from "../src/native";
import { bindReading } from "../src/native/reading";

vi.mock("../src/native/reading", () => ({ bindReading: vi.fn(() => vi.fn()) }));

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");

let detach: (() => void) | undefined;
afterEach(() => {
  detach?.();
  detach = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const snippets = '{trigger:"mk",replacement:"$$0$",options:"tA"}';
const enabled = JSON.stringify({ snippets, snippetsEnabled: true });
const disabled = JSON.stringify({
  snippets,
  snippetsEnabled: false,
  mathPreviewEnabled: false,
});

function deferred() {
  let resolve!: (value: string) => void, reject!: (reason: Error) => void;
  const promise = new Promise<string>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function editor(missing = false) {
  const first = deferred();
  const readUTF8 = vi.fn(() => first.promise);
  const observers = new Map<string, () => void>();
  const z = {
    Profile: { dir: "/profile" },
    File: {
      pathToFile: () => ({ isSymlink: () => false }),
      getResourceAsync: async (url: string) =>
        url.endsWith(".css") ? "body{}" : "{}",
    },
    Prefs: {
      get: (key: string) =>
        key === "obsidianlive.sourcedir"
          ? "/vault"
          : key !== "obsidianlive.export",
      registerObserver: (key: string, callback: () => void) =>
        observers.set(key, callback),
      unregisterObserver: vi.fn(),
    },
    Notifier: { registerObserver: vi.fn(), unregisterObserver: vi.fn() },
    Promise: { delay: async () => {} },
    debug: vi.fn(),
  };
  vi.stubGlobal("Zotero", z);
  vi.stubGlobal("renderTemplate", vi.fn());
  vi.stubGlobal("IOUtils", { exists: async () => !missing, readUTF8 });
  vi.stubGlobal("into", (value: object) => value);
  const w = createWindow(
    '<div id="zotero-item-pane-content"><note-editor id="zotero-note-editor"></note-editor></div>',
  );
  const iframe = createWindow(
    '<div class="primary-editor"></div>',
    "resource://zotero/note-editor/editor.html",
  );
  const d = iframe.document;
  d.head.append = d.head.appendChild;
  // Run the real beforeinput and keydown listeners. Stand in for the
  // ProseMirror document and record which edits the add-on dispatches.
  const dom = d.querySelector(".primary-editor");
  Object.defineProperty(d, "activeElement", { value: dom });
  const tr = {
    replaceWith: vi.fn(() => tr),
    insertText: vi.fn(() => tr),
    setSelection: () => tr,
    scrollIntoView: () => tr,
  };
  let text = "",
    suffix = "";
  const parent = {
    type: { name: "paragraph", spec: {} },
    content: {
      get size() {
        return text.length + suffix.length;
      },
    },
    textBetween: (from: number, to: number) => (text + suffix).slice(from, to),
  };
  const point = {
    parent,
    get parentOffset() {
      return text.length;
    },
    marks: () => [],
    sameParent: () => true,
  };
  const selection = {
    $from: point,
    $to: point,
    get from() {
      return 1 + text.length;
    },
    get to() {
      return 1 + text.length;
    },
    constructor: Object.create({ fromJSON: () => ({}), create: () => ({}) }),
  };
  const view = {
    editable: true,
    dom,
    dispatch: vi.fn(),
    state: {
      doc: {
        textBetween: () => "",
        get textContent() {
          return text + suffix;
        },
      },
      selection,
      tr,
      schema: {
        marks: { code: { isInSet: () => false } },
        nodes: { math_inline: { create: () => "math" } },
      },
    },
  };
  const instance = { instanceID: "test", _editorCore: { view } };
  const type = (input: string) => {
    for (const data of input) {
      const event = new iframe.Event("beforeinput", {
        bubbles: true,
        cancelable: true,
      });
      Object.assign(event, { inputType: "insertText", data });
      dom.dispatchEvent(event);
      if (!event.defaultPrevented) text += data;
    }
    expect(z.debug.mock.calls.flat().join(" ")).not.toContain("input:");
    return text;
  };
  iframe.wrappedJSObject = { _currentEditorInstance: instance };
  const editor = {
    item: {
      id: 1,
      isNote: () => true,
      parentItem: { id: 2, isRegularItem: () => true },
    },
    getCurrentInstance: () => instance,
    _iframe: { contentDocument: d },
  };
  Object.assign(w.document.querySelector("note-editor"), editor);
  w.setInterval = vi.fn();
  w.clearInterval = vi.fn();
  w.cancelAnimationFrame = vi.fn();
  const host = mount(w, (fn) => fn());
  detach = host.detach;
  await vi.waitFor(() => expect(bindReading).toHaveBeenCalledOnce());
  if (!missing) expect(readUTF8).toHaveBeenCalledOnce();
  const reload = async () => {
    const read = deferred();
    readUTF8.mockReturnValueOnce(read.promise);
    observers.get("obsidianlive.sourcedir")!();
    await Promise.resolve();
    return read;
  };
  const math = (before: string, after: string) => {
    dom.classList.add("math-node");
    dom.wrappedJSObject = {
      pmViewDesc: { spec: { _innerView: view, renderMath: vi.fn() } },
    };
    text = before;
    suffix = after;
  };
  const key = (key: string) => {
    const e = new iframe.Event("keydown", { bubbles: true, cancelable: true });
    Object.assign(e, { key });
    dom.dispatchEvent(e);
    expect(z.debug.mock.calls.flat().join(" ")).not.toContain("input:");
    return e.defaultPrevented;
  };
  return { d, first, view, type, reload, tr, math, key };
}

test("typing mk while disabled settings load stays literal without rebinding the reader", async () => {
  const { d, first, view, type } = await editor();
  const style = d.querySelector("#olv-native");
  expect(style).toBeTruthy();
  expect(type("mk")).toBe("mk");
  expect(d.documentElement.classList.contains("olv-preview")).toBe(false);
  first.resolve(disabled);
  await first.promise;
  expect(type(" mk")).toBe("mk mk");
  expect(view.dispatch).not.toHaveBeenCalled();
  expect(d.querySelector("#olv-native")).toBe(style);
  expect(bindReading).toHaveBeenCalledOnce();
});

test("enabled settings affect only new input, without replay", async () => {
  const { d, first, view, type, tr } = await editor();
  expect(type("mk")).toBe("mk");
  first.resolve(enabled);
  await first.promise;
  expect(view.dispatch).not.toHaveBeenCalled();
  expect(d.documentElement.classList.contains("olv-preview")).toBe(true);
  expect(type(" mk")).toBe("mk m");
  expect(view.dispatch).toHaveBeenCalledOnce();
  expect(tr.replaceWith).toHaveBeenCalledWith(4, 5, "math");
  expect(bindReading).toHaveBeenCalledOnce();
});

test.each(["missing", "failed", "invalid"])(
  "the %s settings fallback enables built-ins",
  async (mode) => {
    const { first, view, type } = await editor(mode === "missing");
    if (mode !== "missing") {
      expect(type("mk ")).toBe("mk ");
      if (mode === "failed") first.reject(new Error("read failure"));
      else first.resolve("bad json");
      await first.promise.catch(() => {});
    }
    type("mk");
    expect(view.dispatch).toHaveBeenCalledOnce();
  },
);

test.each(["success", "failure"])(
  "a superseded %s cannot enable shortcuts during a newer read",
  async (mode) => {
    const { first, view, type, reload } = await editor();
    first.resolve(enabled);
    await first.promise;
    const old = await reload();
    expect(type("mk ")).toBe("mk ");
    const latest = await reload();
    if (mode === "success") old.resolve(enabled);
    else old.reject(new Error("stale read"));
    await old.promise.catch(() => {});
    expect(type("mk ")).toBe("mk mk ");
    latest.resolve(disabled);
    await latest.promise;
    expect(type("mk")).toBe("mk mk mk");
    expect(view.dispatch).not.toHaveBeenCalled();
  },
);

test("disabled snippets do not require a serialized rule list", async () => {
  const { first, type, view } = await editor();
  first.resolve('{"snippetsEnabled":false}');
  await first.promise;
  expect(type("mk")).toBe("mk");
  expect(view.dispatch).not.toHaveBeenCalled();
});

test("fraction, matrix and Tab wait for the suite options", async () => {
  const { first, math, key, type, view } = await editor();
  const probe = () => {
    math("x", "");
    expect(type("/")).toBe("x/");
    math("\\begin{pmatrix}", "\\end{pmatrix}");
    expect(key("Enter")).toBe(false);
    math("x", "}");
    expect(key("Tab")).toBe(false);
    expect(view.dispatch).not.toHaveBeenCalled();
  };
  probe();
  first.resolve(
    JSON.stringify({
      snippets: "[]",
      autofractionEnabled: false,
      matrixShortcutsEnabled: false,
      taboutEnabled: false,
    }),
  );
  await first.promise;
  probe();
});

test("late settings cannot replace a newer, settled disabled suite", async () => {
  const { first, reload, view, type } = await editor();
  const latest = await reload();
  latest.resolve(disabled);
  await latest.promise;
  first.resolve(enabled);
  await first.promise;
  expect(type("mk")).toBe("mk");
  expect(view.dispatch).not.toHaveBeenCalled();
});
