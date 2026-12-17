import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { NoMatch } from "../src/native/catalog";
import { mount } from "../src/native";
import { bindStatus } from "../src/native/status";
import { bindReading } from "../src/native/reading";

const run = vi.hoisted(() =>
  vi.fn(async (_item: unknown, _action: string, _valid: () => boolean) => ""),
);
vi.mock("../src/native/export", () => ({ exporter: () => run }));
// The lifecycle fixture has no formatting toolbar. Native UI tests cover its DOM.
vi.mock("../src/native/status", () => ({ bindStatus: vi.fn() }));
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

async function editor(missing = false, inherited = false) {
  let local = inherited ? undefined : "/vault",
    markDB = "/vault";
  let exporting = false;
  const debounce = deferred();
  const queue: (() => Promise<void>)[] = [];
  const first = deferred();
  const readUTF8 = vi.fn((_path: string) => first.promise);
  const observers = new Map<string, Set<() => void>>();
  const notify = (name: string) => {
    for (const f of observers.get(name) ?? []) f();
  };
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
          ? local
          : key === "mdbc.sourcedir"
            ? markDB
            : key === "obsidianlive.export"
              ? exporting
              : true,
      registerObserver: (key: string, callback: () => void) => {
        if (!observers.has(key)) observers.set(key, new Set());
        observers.get(key)!.add(callback);
      },
      unregisterObserver: vi.fn(),
    },
    Notifier: { registerObserver: vi.fn(), unregisterObserver: vi.fn() },
    Promise: {
      delay: async (ms: number) => {
        if (ms === 850) await debounce.promise;
      },
    },
    Items: { get: () => editor.item },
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
  const runs: any[] = [];
  const parent = {
    type: { name: "paragraph", spec: {} },
    content: {
      get size() {
        return text.length + suffix.length;
      },
    },
    textBetween: (from: number, to: number) => (text + suffix).slice(from, to),
    get childCount() {
      return runs.length + 1;
    },
    child: (i: number) => {
      if (i < runs.length) return runs[i];
      const start = runs.reduce((n, node) => n + node.nodeSize, 0);
      return {
        isText: true,
        text: text.slice(start),
        marks: [],
        nodeSize: text.length - start,
      };
    },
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
        rangeHasMark: () => false,
        textBetween: () => "",
        get textContent() {
          return text + suffix;
        },
      },
      selection,
      tr,
      schema: {
        marks: {
          code: { isInSet: () => false },
          link: { isInSet: () => false },
        },
        text: (value: string) => value,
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
      parentID: 2,
      parentItem: { id: 2, isRegularItem: () => true },
    },
    getCurrentInstance: () => instance,
    _iframe: { contentDocument: d, after: vi.fn() },
  };
  Object.assign(w.document.querySelector("note-editor"), editor);
  w.setInterval = vi.fn();
  w.clearInterval = vi.fn();
  w.cancelAnimationFrame = vi.fn();
  const host = mount(w, async (fn) => {
    queue.push(fn);
  });
  detach = host.detach;
  await vi.waitFor(() => expect(bindReading).toHaveBeenCalledOnce());
  if (!missing) expect(readUTF8).toHaveBeenCalledOnce();
  const setSource = (dir: string, inherited = false) => {
    if (inherited) markDB = dir;
    else local = dir;
    notify(inherited ? "mdbc.sourcedir" : "obsidianlive.sourcedir");
  };
  const reload = async (
    dir = "/vault" + readUTF8.mock.calls.length,
    inherited = false,
  ) => {
    const read = deferred();
    readUTF8.mockReturnValueOnce(read.promise);
    setSource(dir, inherited);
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
  const save = () => {
    exporting = true;
    z.Notifier.registerObserver.mock.calls[0][0].notify("modify", "item", [1], {
      1: { noteEditorID: "test" },
    });
  };
  return {
    d,
    first,
    view,
    type,
    seed(value: string, ...children: unknown[]) {
      runs.splice(0, runs.length, ...children);
      text = value;
    },
    reload,
    tr,
    math,
    key,
    setSource,
    readUTF8,
    save,
    debounce,
    queue,
    host,
    parent: editor.item.parentItem,
    setExport(value: boolean) {
      exporting = value;
      notify("obsidianlive.export");
    },
  };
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

test.each(["settled", "pending"])(
  "inherited MarkDB switch replaces a %s suite and blocks old input",
  async (phase) => {
    const { first, type, reload, readUTF8 } = await editor(false, true);
    if (phase === "settled") {
      first.resolve(enabled);
      await first.promise;
    }
    const next = await reload("/other", true);
    expect(readUTF8).toHaveBeenLastCalledWith(
      "/other/.obsidian/plugins/obsidian-latex-suite/data.json",
    );
    first.resolve(enabled);
    await first.promise;
    expect(type("mk ")).toBe("mk ");
    next.resolve(disabled);
    await next.promise;
    expect(type("mk")).toBe("mk mk");
    expect(bindReading).toHaveBeenCalledTimes(2);
  },
);

test("a local override insulates active input and bindings from MarkDB", async () => {
  const { first, readUTF8, setSource, type, view } = await editor();
  first.resolve(enabled);
  await first.promise;
  setSource("/other", true);
  await Promise.resolve();
  type("mk");
  expect(view.dispatch).toHaveBeenCalledOnce();
  expect(readUTF8).toHaveBeenCalledOnce();
  expect(bindReading).toHaveBeenCalledOnce();
});

test.each(["debounce", "serial", "in-flight"])(
  "inherited switch cancels a save at the %s boundary",
  async (phase) => {
    const { save, debounce, queue, setSource } = await editor(false, true);
    save();
    if (phase === "debounce") setSource("/other", true);
    debounce.resolve("");
    await new Promise((ok) => setTimeout(ok, 0));
    if (phase === "in-flight") {
      const finish = deferred();
      run.mockReturnValueOnce(finish.promise);
      const work = queue.shift()!();
      const [_, action, valid] = run.mock.calls[0];
      expect(action).toBe("save");
      expect(valid()).toBe(true);
      setSource("/other", true);
      const stillValid = valid();
      finish.resolve("");
      await work;
      expect(stillValid).toBe(false);
    } else {
      if (phase === "serial") {
        expect(queue).toHaveLength(1);
        setSource("/other", true);
      }
      for (const job of queue) await job();
      expect(run.mock.calls.map((c) => c[1])).not.toContain("save");
    }
  },
);

test.each(["open", "create", "refresh"] as const)(
  "a queued manual %s cannot retarget after switching away and back",
  async (action) => {
    const { host, parent, queue, setSource } = await editor(false, true);
    host.command(parent, action);
    setSource("/other", true);
    setSource("/vault", true);
    await queue[0]();
    expect(run).not.toHaveBeenCalled();
  },
);

test("an ignored MarkDB switch preserves queued manual and save operations", async () => {
  const { host, parent, queue, setSource, save, debounce } = await editor();
  host.command(parent, "open");
  save();
  setSource("/other", true);
  debounce.resolve("");
  await new Promise((ok) => setTimeout(ok, 0));
  for (const job of queue) await job();
  expect(run.mock.calls.map((c) => c[1])).toEqual(["open", "save"]);
});

test("detaching with a pending inherited read removes styles and prevents late preview", async () => {
  const { first, d, reload } = await editor(false, true);
  first.resolve(enabled);
  await first.promise;
  expect(d.documentElement.classList.contains("olv-preview")).toBe(true);
  const next = await reload("/other", true);
  expect(d.querySelector("#olv-native")).toBeTruthy();
  detach!();
  detach = undefined;
  next.resolve(enabled);
  await next.promise;
  expect(d.querySelector("#olv-native")).toBeNull();
  expect(d.documentElement.classList.contains("olv-preview")).toBe(false);
  expect(d.documentElement.classList.contains("olv-style")).toBe(false);
});

test("detaching removes the active preview and native stylesheet", async () => {
  const { first, d } = await editor();
  first.resolve(enabled);
  await first.promise;
  expect(d.documentElement.classList.contains("olv-preview")).toBe(true);
  expect(d.querySelector("#olv-native")).toBeTruthy();
  detach!();
  detach = undefined;
  expect(d.documentElement.classList.contains("olv-preview")).toBe(false);
  expect(d.documentElement.classList.contains("olv-style")).toBe(false);
  expect(d.querySelector("#olv-native")).toBeNull();
});

test("a newer inherited suite enables input after an unfinished first read", async () => {
  const { first, reload, type, view } = await editor(false, true);
  const next = await reload("/other", true);
  first.resolve(disabled);
  await first.promise;
  expect(type("mk ")).toBe("mk ");
  next.resolve(enabled);
  await next.promise;
  type("mk");
  expect(view.dispatch).toHaveBeenCalledOnce();
});

test.each([
  { idle: true, parents: [2], shared: false },
  { idle: false, parents: [2], shared: true },
  { idle: false, parents: [2, 4], shared: false },
])(
  "vault changes and export re-enable keep checks in both mounts (second idle=$idle, shared parent=$shared)",
  async ({ idle, parents, shared }) => {
    const first = await editor(true, true);
    const second = createWindow(
      '<div id="zotero-item-pane-content"><note-editor id="zotero-note-editor"></note-editor></div>',
    );
    const frame = createWindow(
      '<div class="primary-editor"></div>',
      "resource://zotero/note-editor/editor.html",
    );
    frame.document.head.append = frame.document.head.appendChild;
    const instance = { instanceID: "second" };
    frame.wrappedJSObject = { _currentEditorInstance: instance };
    if (!idle)
      Object.assign(second.document.querySelector("note-editor"), {
        item: {
          id: 3,
          isNote: () => true,
          parentItem: { id: shared ? 2 : 4, isRegularItem: () => true },
        },
        getCurrentInstance: () => instance,
        _iframe: { contentDocument: frame.document },
      });
    second.setInterval = vi.fn();
    second.clearInterval = vi.fn();
    const other = mount(second, async (fn) => {
      first.queue.push(fn);
    });
    try {
      await Promise.resolve();
      await Promise.resolve();
      run.mockResolvedValue("Verified · note.md");
      async function check() {
        await new Promise((ok) => setTimeout(ok, 0));
        for (const work of first.queue.splice(0)) await work();
        expect(
          run.mock.calls.map(([item, action]) => [
            (item as { id: number }).id,
            action,
          ]),
        ).toEqual(parents.map((id) => [id, "check"]));
        for (const [, read] of vi
          .mocked(bindStatus)
          .mock.calls.slice(-parents.length))
          expect(read()?.kind).toBe("verified");
        run.mockClear();
      }
      first.setExport(true);
      await check();
      first.setSource("/other", true);
      if (shared) {
        first.host.detach();
        detach = undefined;
        await check();
        return;
      }
      await check();
      first.setExport(false);
      first.setExport(true);
      await check();
    } finally {
      other.detach();
      run.mockResolvedValue("");
    }
  },
);

test.each([
  "$25 each + tax. Let ",
  "$25 pre-tax. Let ",
  "$1,250.50 fees + delivery。设",
  "“Cost $25 each + tax.” Let ",
  "“Cost $25 pre-tax.” Let ",
  '"From $1,234.50 door-to-door!" Next ',
  "'Price $12 fees + delivery?' Now ",
  "（“总计 $300 服务费 + 运费。”）设",
  "「费用 $10 保费 + 其他?」 设",
  "「总计 $300 服务费 + 运费。」",
  "原价 $25 每件。「现价 $10 每件。总计 $300 服务费 + 运费。」",
  "「总计 $300 服务费 + 运费。」 ",
  "此前：“价格 $25 每件 + 运费！”",
  "此前：“价格 $25 每件 + 运费！” ",
  "他说：「『总计 $300 服务费 + 运费？』」",
  "参考（‘费用 $1,200.50 保费 + 其他。’）",
  '报价 "总计 $300 服务费 + 运费。"',
  "'费用 $10 保费 + 其他？'",
  "他说'费用 $10 保费 + 其他？'",
  "‘Trader’s fee $25 per-item。’",
  "(“They said ‘From $12 per-item.’”) Then ",
])(
  "Markdown does not turn the price sentence %j into a native formula",
  async (price) => {
    const { type, view, tr } = await editor(true);
    expect(type(price + "$a + b")).toBe(price + "$a + b");
    expect(view.dispatch).not.toHaveBeenCalled();
    type("$");
    expect(tr.replaceWith).toHaveBeenCalledWith(
      price.length + 1,
      price.length + 7,
      "math",
    );
  },
);

test.each([
  "2 xy + 3.14",
  "2 xy + z\\.” t",
  "2 xy + \\text{“a.” b}",
  "2 xy + z.”",
  "2 xy + z。」",
  "2 xy + 「z。」",
  "2 xy + z！”",
])(
  "Markdown keeps quoted or decimal punctuation in math for %j",
  async (body) => {
    const { type, tr } = await editor(true);
    type("$" + body + "$");
    expect(tr.replaceWith).toHaveBeenCalledWith(1, body.length + 2, "math");
  },
);

test.each([
  ["「前文」 ", "2 xy + z。」"],
  ["「原价 $25 每件。」现价 $10 每件。例 ", "2 xy + z。」"],
  ["前文 “", "2 xy + z。」"],
  ["「例子 ", "2 xy + 「z。」"],
  ["\\「例子 ", "2 xy + z。」"],
  ["[[Example|「]] ", "2 xy + z。」"],
  ["「opaque\uFFFC", "2 xy + z。」"],
  ["It's ", "2 xy + z。'"],
])(
  "Markdown preserves an attached formula closer after %j",
  async (prefix, body) => {
    const { type, tr, view } = await editor(true);
    expect(type(prefix + "$" + body)).toBe(prefix + "$" + body);
    expect(view.dispatch).not.toHaveBeenCalled();
    type("$");
    expect(tr.replaceWith).toHaveBeenCalledWith(
      prefix.length + 1,
      prefix.length + body.length + 2,
      "math",
    );
  },
);

test.each([
  ["「原价 $25 每件。」$x + 「y$ 现价 $10 每件。例 ", "2 xy + z。」", true],
  ["「原价 $25 每件。」`「` 现价 $10 每件。例 ", "2 xy + z。」", true],
  [
    "原价 $25 每件。「$x + 」y$ 现价 $10 每件。总计 ",
    "300 服务费 + 运费。」",
    false,
  ],
  [
    "原价 $25 每件。「[[Example|」]] 现价 $10 每件。总计 ",
    "300 服务费 + 运费。」",
    false,
  ],
])(
  "Markdown reads prior prices and markup in %j",
  async (prefix, body, math) => {
    const { seed, type, tr } = await editor(true);
    seed(prefix);
    type("$" + body + "$");
    if (math)
      expect(tr.replaceWith).toHaveBeenCalledWith(
        prefix.length + 1,
        prefix.length + body.length + 2,
        "math",
      );
    else expect(tr.replaceWith).not.toHaveBeenCalled();
  },
);

test.each(["2 x", "2 xy", "2.5 α", "2 x!", "2 + x"])(
  "Markdown preserves the quoted price after a seeded numeric formula before Han text (%s)",
  async (body) => {
    const { seed, type, tr, view } = await editor(true);
    const prefix =
      "计算$" + body + "$的值。「原价 $25 每件。现价 $10 每件。总计 ";
    const price = "$300 服务费 + 运费。」";
    seed(prefix);
    expect(type(price + "$a + b ")).toBe(prefix + price + "$a + b ");
    expect(view.dispatch).not.toHaveBeenCalled();
    type("$");
    const start = prefix.length + price.length + 1;
    expect(tr.replaceWith).toHaveBeenCalledWith(start, start + 7, "math");
  },
);

test.each([
  "已知$2 x$的值，x=3 时的报价为「原价 $25 每件。现价 $10 每件。总计 ",
  "已知$2.5 α$的值，甲 + 乙 为「总计 ",
  "价格 $25 每件$甲,乙 \\in S$。「原价 $25 每件。现价 $10 每件。总计 ",
  "价格 $1,234.50 每件$甲,乙 \\in \\text{a。b!}$。「总计 ",
  "计算$2 x$的值。「总计 ",
  "计算$x + y$。「总计 ",
])(
  "Markdown leaves the seeded formula and quoted price intact after %j",
  async (prefix) => {
    const { seed, type, tr, view } = await editor(true);
    const price = "$300 服务费 + 运费。」";
    seed(prefix);
    expect(type(price + "$a + b ")).toBe(prefix + price + "$a + b ");
    expect(view.dispatch).not.toHaveBeenCalled();
    type("$");
    const start = prefix.length + price.length + 1;
    expect(tr.replaceWith).toHaveBeenCalledWith(start, start + 7, "math");
  },
);

test.each([
  ["价格 $25 每件", "甲,乙 \\in S"],
  ["价格$25 元", "甲,乙 \\in S"],
  ["价格 $25 USD", "甲,乙 \\in S"],
  ["Cost $25 each", "甲,乙 \\in S"],
  ["计算$2 x$的值", " a + b"],
  ["计算$2 x$的值", " (x + y)"],
  ["Cost $25 each", " 2 xy + z"],
  ["Cost $25 pre-tax, let ", "a + b"],
  ["Cost $25 each + tax, let ", "甲,乙 \\in S"],
  ["Cost $25/ea. Let ", "a + b"],
  ["计算$2 x$的值", " 甲,乙 \\in S"],
])(
  "Markdown converts just the next delimited expression after %j",
  async (prefix, body) => {
    const { seed, type, tr, view } = await editor(true);
    seed(prefix + "$" + body);
    type("$");
    expect(view.dispatch).toHaveBeenCalledOnce();
    expect(tr.replaceWith).toHaveBeenCalledWith(
      prefix.length + 1,
      prefix.length + body.length + 2,
      "math",
    );
  },
);

test.each(["已知$2 x$求", "已知$2 xy$求", "已知$2 + x$求", "已知$x$求"])(
  "Markdown keeps the next spaced opener after %j",
  async (prefix) => {
    const { seed, type, tr, view } = await editor(true);
    seed(prefix);
    expect(type("$")).toBe(prefix + "$");
    expect(view.dispatch).not.toHaveBeenCalled();
    // Zotero also tries to convert a dollar pair on the following space.
    type(" ");
    const start = prefix.length + 1;
    expect(tr.insertText).toHaveBeenCalledWith(" ", start + 1, start + 1);
    expect(tr.replaceWith).not.toHaveBeenCalled();
    seed(prefix + "$ ");
    type("x y + z $");
    expect(tr.replaceWith).toHaveBeenCalledOnce();
    expect(tr.replaceWith).toHaveBeenCalledWith(start, start + 10, "math");
  },
);

test("Markdown leaves a normal space after completed math to Zotero", async () => {
  const { seed, type, view } = await editor(true);
  seed("已知$2 x$求$ x y + z $");
  expect(type(" ")).toBe("已知$2 x$求$ x y + z $ ");
  expect(view.dispatch).not.toHaveBeenCalled();
});

test("typing the leading formula before Han prose converts only the formula", async () => {
  const { type, seed, tr, view } = await editor(true);
  type("计算$2 x$");
  expect(tr.replaceWith).toHaveBeenCalledWith(3, 7, "math");
  // Stand in for the native math atom inserted by this transaction.
  seed("计算\uFFFC");
  const rest =
    "的值。「原价 $25 每件。现价 $10 每件。总计 $300 服务费 + 运费。」$a + b ";
  expect(type(rest)).toBe("计算\uFFFC" + rest);
  expect(view.dispatch).toHaveBeenCalledOnce();
});

test.each(["「单价 $25/件。」设", "“Cost $25/ea.” Let ", "Cost $25/ea. Let "])(
  "Markdown types or resumes after a complete unit price %j",
  async (price) => {
    const { seed, type, view, tr } = await editor(true);
    expect(type(price + "$a + b ")).toBe(price + "$a + b ");
    expect(view.dispatch).not.toHaveBeenCalled();
    seed(price + "$a + b");
    type("$");
    expect(tr.replaceWith).toHaveBeenCalledWith(
      price.length + 1,
      price.length + 7,
      "math",
    );
    seed(price + "$a + b$");
    type(" then $c + d ");
    expect(view.dispatch).toHaveBeenCalledOnce();
  },
);

test.each(["math_inline", "code", "link"])(
  "Markdown retains the outer quote across native %s",
  async (kind) => {
    const { seed, type, view, tr } = await editor(true);
    const left = "「先看 ";
    const marked = kind !== "math_inline";
    const size = marked ? 3 : 5;
    const price = "，总计 $300 服务费 + 运费。」";
    seed(
      left + "\uFFFC".repeat(size),
      { isText: true, text: left, nodeSize: left.length, marks: [] },
      {
        isText: marked,
        text: "」$x",
        nodeSize: size,
        type: { name: kind },
        marks: [{ type: { name: kind } }],
      },
    );
    type(price + "$a + b");
    expect(view.dispatch).not.toHaveBeenCalled();
    type("$");
    const start = left.length + size + price.length + 1;
    expect(tr.replaceWith).toHaveBeenCalledWith(start, start + 6, "math");
  },
);

test.each([
  "$x$ “Cost ",
  "$2 x$ “Cost ",
  "“Cost $25 each + tax.” [[Evidence|Value $x]] Let ",
  "[[Evidence|Value $x]] Let ",
  "`$x` Let ",
  "price \\$5 then ",
])(
  "Markdown cannot reuse a protected or paired dollar after %j",
  async (prefix) => {
    const { seed, type, tr, view } = await editor(true);
    seed(prefix);
    expect(type("$")).toBe(prefix + "$");
    expect(view.dispatch).not.toHaveBeenCalled();
    type(" ");
    expect(tr.replaceWith).not.toHaveBeenCalled();
    seed(prefix + "$ a + b");
    type("$");
    expect(tr.replaceWith).toHaveBeenCalledWith(
      prefix.length + 1,
      prefix.length + 8,
      "math",
    );
  },
);

test.each([
  "x + \\$5",
  "x + \\$5 + \\$8",
  "2/y",
  "2 / y",
  "2/y。",
  "2/y\\. t",
  "2/y + z",
  "2/\\text{a。b}",
  "x + \\\\",
])("Markdown waits for two eligible delimiters around %j", async (body) => {
  const { type, tr, view } = await editor(true);
  const left = "“Cost $25 each + tax.” Let ";
  expect(type(left + "$" + body)).toBe(left + "$" + body);
  expect(view.dispatch).not.toHaveBeenCalled();
  type("$");
  expect(tr.replaceWith).toHaveBeenCalledWith(
    left.length + 1,
    left.length + body.length + 2,
    "math",
  );
});

test("a space cannot retry a protected dollar as a closer", async () => {
  const { seed, type, tr, view } = await editor(true);
  seed("Let $x + \\");
  expect(type("$")).toBe("Let $x + \\$");
  expect(view.dispatch).not.toHaveBeenCalled();
  type(" ");
  expect(tr.insertText).toHaveBeenCalledWith(" ", 12, 12);
  expect(tr.replaceWith).not.toHaveBeenCalled();
});

test("plain operational errors fail instead of pausing a native check", async () => {
  const first = await editor(true);
  run.mockRejectedValueOnce(new Error("Backup verification failed."));
  first.setExport(true);
  await new Promise((ok) => setTimeout(ok, 0));
  await first.queue[0]();
  expect(vi.mocked(bindStatus).mock.calls.at(-1)![1]()).toMatchObject({
    kind: "failed",
    text: "Export failed · Backup verification failed.",
  });
});

test("a declared safety stop pauses and preserves its recovery message", async () => {
  const first = await editor(true);
  run.mockRejectedValueOnce(
    new NoMatch("No match. Check Open in Zotero and MarkDB."),
  );
  first.setExport(true);
  await new Promise((ok) => setTimeout(ok, 0));
  await first.queue[0]();
  expect(vi.mocked(bindStatus).mock.calls.at(-1)![1]()).toMatchObject({
    kind: "paused",
    text: "Paused · No match. Check Open in Zotero and MarkDB.",
  });
});
