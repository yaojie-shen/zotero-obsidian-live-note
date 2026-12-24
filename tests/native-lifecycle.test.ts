import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import type { NoteTarget } from "../src/native/export";
import { NoMatch, PendingSave } from "../src/native/catalog";
import { mount } from "../src/native";
import { bindStatus } from "../src/native/status";
import { bindReading } from "../src/native/reading";

const run = vi.hoisted(() =>
  vi.fn(
    async (
      _item: unknown,
      _action: string | { open: NoteTarget },
      _valid: () => boolean,
      _preview?: (s: string) => void,
      _matched?: (target: NoteTarget) => void,
    ) => "",
  ),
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

async function editor(
  missing = false,
  inherited = false,
  only?: string,
  noGate = false,
) {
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
    ObsidianLiveExport: noGate
      ? undefined
      : {
          accepting: () => exporting,
          subscribe(callback: () => void) {
            const key = "obsidianlive.export";
            if (!observers.has(key)) observers.set(key, new Set());
            observers.get(key)!.add(callback);
            return () => observers.get(key)?.delete(callback);
          },
        },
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
              : !only || key === "obsidianlive." + only,
      registerObserver: (key: string, callback: () => void) => {
        if (!observers.has(key)) observers.set(key, new Set());
        observers.get(key)!.add(callback);
      },
      unregisterObserver: vi.fn(),
    },
    Notifier: { registerObserver: vi.fn(), unregisterObserver: vi.fn() },
    Promise: {
      delay: async (ms: number) => {
        if (ms === 2500) await debounce.promise;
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
    setMeta: vi.fn(() => tr),
    delete: vi.fn(() => tr),
    addMark: vi.fn(() => tr),
    removeStoredMark: vi.fn(() => tr),
    split: vi.fn(() => tr),
    replaceWith: vi.fn(() => tr),
    insertText: vi.fn(() => tr),
    setSelection: () => tr,
    scrollIntoView: () => tr,
  };
  let text = "",
    suffix = "";
  const runs: any[] = [];
  const parent = {
    canReplaceWith: () => true,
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
    index: () => 0,
    depth: 1,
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
          em: { create: () => "italic" },
          backgroundColor: { create: () => "backgroundColor" },
          code: { isInSet: () => false, create: () => "code" },
          link: { isInSet: () => false, create: (attrs: object) => attrs },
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
    poll: () => w.setInterval.mock.calls[0][0](),
    notify,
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
    note: editor.item,
    instance,
    passive: (id: number) =>
      z.Notifier.registerObserver.mock.calls[0][0].notify(
        "modify",
        "item",
        [id],
        {},
      ),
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
      first.setExport(false);
      first.setSource("/other", true);
      first.setExport(true);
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

async function manual(input: string, prefix = "") {
  const { type, view, seed } = await editor(true);
  // Leave existing code marks and wikilinks untouched.
  seed(prefix);
  expect(type(input)).toBe(prefix + input);
  seed(prefix + input.slice(0, -1));
  expect(type("$")).toBe(prefix + input);
  expect(view.dispatch).not.toHaveBeenCalled();
}

// These ambiguous, deliberately unescaped inputs used to trigger price
// heuristics. With no Zotero input rules in this fixture, every character
// must reach the host unchanged, including a possible closing delimiter.
test.each([
  ["$2 + x $ “Cost ", "$25"],
  ["Cost $25 [[Evidence|Value \\$5]] ", "$a"],
  ["", "$x+y$"],
  ["", "$2+3$"],
  ["", "$$"],
  ["", "$"],
  ["$x+y", "$"],
  ["$x+y$", " "],
  ["$x$", "2"],
  ["$x$", "a"],
  ["$x$ and ", "$y$"],
  ["\\$25 then ", "$a+b$"],
  ["\\\\$x", "$ "],
  ["", "$a$$b$"],
])("native dollar timing after %j with %j", async (prefix, input) => {
  const { seed, type, view, key } = await editor(true);
  seed(prefix);
  expect(type(input)).toBe(prefix + input);
  expect(key("Enter")).toBe(false);
  expect(view.dispatch).not.toHaveBeenCalled();
});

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
])("manual delimiters pass through price prose %j", (price) =>
  manual("$a + b$", price),
);

test.each([
  "2 xy + 3.14",
  "2 xy + z\\.” t",
  "2 xy + \\text{“a.” b}",
  "2 xy + z.”",
  "2 xy + z。」",
  "2 xy + 「z。」",
  "2 xy + z！”",
])("manual delimiters pass through punctuation %j", (body) =>
  manual("$" + body + "$"),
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
])("manual delimiters pass through quoted prefix %j", (prefix, body) =>
  manual("$" + body + "$", prefix),
);

test.each([
  ["「原价 $25 每件。」$x + 「y$ 现价 $10 每件。例 ", "2 xy + z。」"],
  ["「原价 $25 每件。」`「` 现价 $10 每件。例 ", "2 xy + z。」"],
  ["原价 $25 每件。「$x + 」y$ 现价 $10 每件。总计 ", "300 服务费 + 运费。」"],
  [
    "原价 $25 每件。「[[Example|」]] 现价 $10 每件。总计 ",
    "300 服务费 + 运费。」",
  ],
])("manual delimiters pass through prior markup %j", (prefix, body) =>
  manual("$" + body + "$", prefix),
);

// Preserve the full former currency cases. A fake editor has no native
// conversion, so the add-on must leave every original step to the host.
async function nativeSteps(...cases: [string, ...string[]][]) {
  const { seed, type, view } = await editor(true);
  for (let [prefix, ...steps] of cases) {
    seed(prefix);
    for (const step of steps) {
      prefix += step;
      expect(type(step)).toBe(prefix);
      expect(view.dispatch).not.toHaveBeenCalled();
    }
  }
}
test.each(["2 x", "2 xy", "2.5 α", "2 x!", "2 + x"])(
  "manual delimiters pass through numeric expression %j",
  (body) =>
    nativeSteps(
      ["", "$" + body + "$"],
      ["$" + body, "$"],
      [
        "计算$" + body + "$的值。「原价 $25 每件。现价 $10 每件。总计 ",
        "$300 服务费 + 运费。」$a + b ",
        "$",
      ],
    ),
);

test.each([
  "已知$2 x$的值，x=3 时的报价为「原价 $25 每件。现价 $10 每件。总计 ",
  "已知$2.5 α$的值，甲 + 乙 为「总计 ",
  "价格 $25 每件$甲,乙 \\in S$。「原价 $25 每件。现价 $10 每件。总计 ",
  "价格 $1,234.50 每件$甲,乙 \\in \\text{a。b!}$。「总计 ",
  "计算$2 x$的值。「总计 ",
  "计算$x + y$。「总计 ",
])("manual delimiters pass through seeded prose %j", (prefix) =>
  nativeSteps(
    [prefix, "$a + b$"],
    [prefix + "$a + b", "$"],
    [prefix, "$300 服务费 + 运费。」$a + b ", "$"],
  ),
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
])("manual delimiters pass through adjacent expression %j", (prefix, body) =>
  manual("$" + body + "$", prefix),
);

test.each(["已知$2 x$求", "已知$2 xy$求", "已知$2 + x$求", "已知$x$求"])(
  "manual delimiters pass through spaced opener %j",
  async (prefix) => {
    await nativeSteps(
      [prefix, "$a + b$"],
      [prefix + "$a + b", "$"],
      [prefix, "$", " ", "x y + z $"],
      [prefix + "$ ", "x y + z $"],
    );
  },
);

test.each(["「单价 $25/件。」设", "“Cost $25/ea.” Let ", "Cost $25/ea. Let "])(
  "manual delimiters pass through unit price %j",
  async (price) => {
    await nativeSteps(
      [price, "$a + b$"],
      ["", price + "$a + b "],
      [price + "$a + b", "$"],
      [price + "$a + b$", " then $c + d "],
    );
  },
);

test("resume a completed spaced formula and continue through Han text", async () => {
  const rest =
    "的值。「原价 $25 每件。现价 $10 每件。总计 $300 服务费 + 运费。」$a + b ";
  await nativeSteps(
    ["已知$2 x$求$ x y + z $", " "],
    ["", "计算$2 x$", rest],
    ["计算\uFFFC", rest],
  );
});
test.each(["math_inline", "code", "link"])(
  "Manual delimiters remain native across native %s",
  async (kind) => {
    const { seed, type, view } = await editor(true);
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
    expect(view.dispatch).not.toHaveBeenCalled();
  },
);

test.each([
  "$x$ “Cost ",
  "$2 x$ “Cost ",
  "“Cost $25 each + tax.” [[Evidence|Value $x]] Let ",
  "[[Evidence|Value $x]] Let ",
  "`$x` Let ",
  "price \\$5 then ",
])("manual delimiters pass through protected prefix %j", async (prefix) => {
  const { seed, type, view, tr } = await editor(true);
  seed(prefix);
  expect(type("$")).toBe(prefix + "$");
  expect(view.dispatch).not.toHaveBeenCalled();
  type(" ");
  expect(tr.replaceWith).not.toHaveBeenCalled();
  expect(tr.insertText).toHaveBeenCalledTimes(prefix.includes("\\$") ? 1 : 0);
  seed(prefix);
  expect(type("$a + b$")).toBe(prefix + "$a + b$");
  seed(prefix + "$ a + b");
  expect(type("$")).toBe(prefix + "$ a + b$");
  expect(tr.replaceWith).not.toHaveBeenCalled();
});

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
])("manual delimiters pass through escaped body %j", (body) =>
  nativeSteps(
    ["", "$" + body + "$"],
    ["$" + body, "$"],
    ["", "“Cost $25 each + tax.” Let $" + body, "$"],
  ),
);

test("task star is excluded from emphasis and model offsets stay exact", async () => {
  const { seed, type, view, tr } = await editor(true);
  Object.assign(view.state.selection.$from, {
    depth: 3,
    node: (depth: number) => ({
      type: { name: depth === -1 ? "listItem" : "bulletList" },
    }),
  });
  seed("[*] Read *now");
  type("*");
  expect(tr.delete.mock.calls).toEqual([
    [14, 14],
    [10, 11],
  ]);
  expect(tr.addMark).toHaveBeenCalledWith(10, 13, "italic");
  expect(view.dispatch).toHaveBeenCalledOnce();
});
test("escaped replacement uses the selected range, and selection Enter stays native", async () => {
  const { seed, type, view, tr, key } = await editor(true);
  seed("\\$x$");
  Object.defineProperty(view.state.selection, "to", { value: 6 });
  expect(key("Enter")).toBe(false);
  type(".");
  expect(tr.insertText).toHaveBeenCalledWith(".", 5, 6);
  expect(tr.split).not.toHaveBeenCalled();
});
test("heading Enter and punctuation stay native if math cannot be inserted", async () => {
  const { seed, type, view, key } = await editor(true);
  Object.assign(view.state.selection.$from.parent, {
    type: { name: "heading", spec: {} },
    canReplaceWith: () => false,
  });
  seed("\\$x$");
  expect(key("Enter")).toBe(false);
  expect(type(".")).toBe("\\$x$.");
  expect(view.dispatch).not.toHaveBeenCalled();
});
test.each([
  "Let $x + \\$",
  "\\$x$",
  "\\$x\\$",
  "\\\\\\$x$",
  "Cost $25 [[Evidence|Value \\$5]] $",
])(
  "only the follow-up character is inserted after an escaped endpoint in %j",
  async (source) => {
    const { type, tr, seed, key } = await editor(true);
    seed(source);
    expect(key("Enter")).toBe(true);
    expect(tr.split).toHaveBeenCalledWith(source.length + 1, 1);
    for (const key of [" ", "."]) {
      type(key);
      expect(tr.insertText).toHaveBeenLastCalledWith(
        key,
        source.length + 1,
        source.length + 1,
      );
    }
    expect(tr.replaceWith).not.toHaveBeenCalled();
  },
);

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
    missing: true,
  });
});

test("toolbar Create Obsidian Note… creates once, refreshes status without extra alert, and alerts on error", async () => {
  const f = await editor(true, true);
  const alert = vi.fn();
  (globalThis as any).Zotero.alert = alert;
  run.mockRejectedValueOnce(
    new NoMatch("No match. Check Open in Zotero and MarkDB."),
  );
  f.setExport(true);
  await new Promise((ok) => setTimeout(ok, 0));
  await f.queue.shift()!();
  const [, read, , , , create] = vi.mocked(bindStatus).mock.calls.at(-1)!;
  expect(read()?.missing).toBe(true);

  run.mockResolvedValueOnce("Created · paper.md");
  create!();
  // Concurrent click while creation is queued must not queue a second prompt.
  create!();
  expect(f.queue).toHaveLength(1);
  await f.queue.shift()!();
  expect(run).toHaveBeenLastCalledWith(
    f.parent,
    "create",
    expect.any(Function),
  );
  expect(alert).not.toHaveBeenCalled();
  // Creation triggers a read-only recheck so toolbar transitions to Verified.
  await new Promise((ok) => setTimeout(ok, 0));
  run.mockResolvedValueOnce("Verified · paper.md");
  await f.queue.shift()!();
  expect(read()).toMatchObject({
    kind: "verified",
    text: "Verified · paper.md",
  });

  // Errors from toolbar create still alert clearly.
  run.mockRejectedValueOnce(new NoMatch("No match. Check Open in Zotero and MarkDB."));
  vi.mocked(bindStatus).mock.calls.at(-1)![2]();
  await new Promise((ok) => setTimeout(ok, 0));
  await f.queue.shift()!();
  run.mockRejectedValueOnce(new Error("A valid citation key is required."));
  create!();
  await f.queue.shift()!();
  expect(alert).toHaveBeenCalledWith(
    expect.anything(),
    "Obsidian Live Note",
    "A valid citation key is required.",
  );
});

test("library menu create and refresh schedule a status recheck after succeeding", async () => {
  const f = await editor(true, true);
  const alert = vi.fn();
  (globalThis as any).Zotero.alert = alert;
  f.setExport(true);
  await new Promise((ok) => setTimeout(ok, 0));
  await f.queue.shift()!();
  run.mockClear();
  run.mockResolvedValueOnce("Created · paper.md");
  f.host.command(f.parent, "create");
  await f.queue.shift()!();
  expect(alert).toHaveBeenCalledWith(
    expect.anything(),
    "Obsidian Live Note",
    "Created · paper.md",
  );
  await new Promise((ok) => setTimeout(ok, 0));
  run.mockResolvedValueOnce("Verified · paper.md");
  await f.queue.shift()!();
  expect(run.mock.calls.map((c) => c[1])).toEqual(["create", "check"]);
});

test("PendingSave exposes Export now which immediately runs a save and updates to Exported", async () => {
  const f = await editor(true, true);
  run.mockRejectedValueOnce(
    new PendingSave("Changes pending the next native save."),
  );
  f.setExport(true);
  await new Promise((ok) => setTimeout(ok, 0));
  await f.queue.shift()!();
  const [, read, , , , , exportNow] = vi.mocked(bindStatus).mock.calls.at(-1)!;
  expect(read()).toMatchObject({
    kind: "paused",
    text: "Paused · Changes pending the next native save.",
    exportable: true,
    preview: undefined,
  });

  run.mockResolvedValueOnce("Exported · paper.md");
  exportNow!();
  await new Promise((ok) => setTimeout(ok, 0));
  await f.queue.shift()!();
  expect(run).toHaveBeenLastCalledWith(
    f.parent,
    "save",
    expect.any(Function),
    expect.any(Function),
    expect.any(Function),
  );
  expect(read()).toMatchObject({
    kind: "exported",
    text: "Exported · paper.md",
  });
  expect(read()?.exportable).toBeUndefined();
});

test("escaped title Enter moves to an existing paragraph with no generic split", async () => {
  const { seed, key, view, tr } = await editor(true);
  const text = "[!tip] \\$x$";
  seed(text);
  const point = view.state.selection.$from;
  const p = point.parent;
  const quote = {
    type: { name: "blockquote" },
    firstChild: p,
    childCount: 2,
    child: () => p,
  };
  const first = {
    type: { name: "text" },
    marks: [],
    isText: true,
    nodeSize: text.length,
    text,
  };
  Object.assign(p, { firstChild: first, child: () => first });
  Object.assign(point, {
    node: () => quote,
    depth: 2,
    start: () => 2,
    end: () => text.length + 2,
    before: () => 0,
  });
  Object.assign(view.state.selection, {
    empty: true,
    head: 2 + text.length,
    $head: point,
  });
  Object.assign(view.state.schema.nodes, { paragraph: p.type });
  expect(key("Enter")).toBe(true);
  expect(tr.split).not.toHaveBeenCalled();
  expect(view.dispatch).toHaveBeenCalledOnce();
});

test.each(["$x_i+y_j$", "$a_{i}+b_{j}$", "$a*b*c$", "$$x_i+y_j$$"])(
  "native math keeps every typed or resumed delimiter in %s",
  async (input) => {
    const { view, type, seed } = await editor(true);
    for (const at of [0, input.lastIndexOf("_"), input.lastIndexOf("*")]) {
      if (at < 0) continue;
      seed(input.slice(0, at));
      expect(type(input.slice(at) + " ")).toBe(input + " ");
      expect(view.dispatch).not.toHaveBeenCalled();
    }
  },
);
test("formatting begins after a completed math span and still supports prose code", async () => {
  const { view, seed, type, tr } = await editor(true);
  seed("$x_i$ then ");
  expect(type("tail_")).toBe("$x_i$ then tail_");
  expect(view.dispatch).not.toHaveBeenCalled();
  seed("$x_i$ then ");
  type("_now_");
  expect(tr.addMark).toHaveBeenCalledWith(12, 15, "italic");
  seed("More ");
  type("`code`");
  expect(tr.addMark).toHaveBeenCalledWith(6, 10, "code");
});

test.each(["checkboxes", "callouts"])(
  "only %s binds the marker guards without regular shortcuts",
  async (setting) => {
    const { seed, view, type, key, tr } = await editor(true, false, setting);
    const task = setting === "checkboxes";
    Object.assign(view.state.selection.$from, {
      depth: task ? 3 : 2,
      node: (d: number) => ({
        type: {
          name: task ? (d === -1 ? "listItem" : "bulletList") : "blockquote",
        },
      }),
    });
    seed("");
    expect(type("mk _em_ ")).toBe("mk _em_ ");
    seed("\\$x$");
    expect(type(" ")).toBe("\\$x$ ");
    seed("\\$x$");
    expect(key("Enter")).toBe(false);
    expect(view.dispatch).not.toHaveBeenCalled();
    if (task) {
      seed("[");
      type('"');
      expect(tr.insertText).toHaveBeenCalledWith('"', 2, 2);
      seed("[*] Read ");
      type("*");
      expect(tr.insertText).toHaveBeenCalledWith("*", 10, 10);
    }
    const left = task ? "[b] Read " : "[!tip] Read ";
    seed(left + "[paper](https://example.org");
    type(")");
    expect(tr.addMark).toHaveBeenCalledWith(left.length + 1, left.length + 6, {
      href: "https://example.org",
    });
    expect(tr.setMeta).toHaveBeenCalledWith("closeHistory$", true);
  },
);

test.each(["\\$x$", "$x\\$"])(
  "only the escape safeguard runs in inline code after %j",
  async (source) => {
    const { seed, view, type, tr, key } = await editor(true);
    view.state.schema.marks.code.isInSet = () => true;
    seed("plain ");
    expect(type("mk _word_ [[Evid /")).toBe("plain mk _word_ [[Evid /");
    seed("$x$");
    expect(type(" ")).toBe("$x$ ");
    expect(view.dispatch).not.toHaveBeenCalled();
    seed(source);
    expect(key("ArrowLeft")).toBe(false);
    expect(key("Enter")).toBe(true);
    expect(tr.split).toHaveBeenCalledWith(source.length + 1, 1);
    type(" ");
    expect(tr.insertText).toHaveBeenCalledWith(
      " ",
      source.length + 1,
      source.length + 1,
    );
    Object.defineProperty(view.state.selection, "to", {
      value: source.length + 2,
    });
    type(".");
    expect(tr.insertText).toHaveBeenCalledWith(
      ".",
      source.length + 1,
      source.length + 2,
    );
    expect(tr.addMark).not.toHaveBeenCalled();
  },
);

test("trailing link offsets include whole atoms and preserve earlier marked runs", async () => {
  const { seed, view, type, tr } = await editor(true);
  Object.assign(view.state.selection.$from, {
    depth: 2,
    node: () => ({ type: { name: "blockquote" } }),
  });
  const left = "[!note] Left ",
    tail = " and ",
    source = "[paper](https://example.org";
  const prefix = left + "\uFFFC".repeat(5) + tail;
  seed(
    prefix + source,
    { isText: true, nodeSize: left.length, text: left, marks: [] },
    { isText: false, type: { name: "math_inline" }, nodeSize: 5, marks: [] },
  );
  type(")");
  const at = prefix.length + 1;
  expect(tr.addMark).toHaveBeenCalledWith(at, at + 5, {
    href: "https://example.org",
  });
  expect(tr.delete.mock.calls).toEqual([
    [at + 6, at + source.length],
    [at, at + 1],
  ]);
});

test("a marker cannot consume a protected link label or a Markdown image", async () => {
  const { view, seed, type, tr } = await editor(true);
  Object.assign(view.state.selection.$from, {
    depth: 3,
    node: (d: number) => ({
      type: { name: d === -1 ? "listItem" : "bulletList" },
    }),
  });
  const left = "[!] Read [";
  const label = "paper";
  const source = left + label + "](https://example.org";
  seed(
    source,
    { isText: true, text: left, nodeSize: left.length, marks: [] },
    {
      isText: true,
      text: label,
      nodeSize: label.length,
      marks: [{ type: { name: "code" } }],
    },
  );
  type(")");
  expect(tr.insertText).toHaveBeenCalledWith(
    ")",
    source.length + 1,
    source.length + 1,
  );
  seed("[!] Read ![photo](image");
  type(")");
  expect(tr.insertText).toHaveBeenCalledTimes(2);
  expect(tr.addMark).not.toHaveBeenCalled();
  expect(tr.delete).not.toHaveBeenCalled();
});

test.each(["[b] ", "[!tip] ", "[!summary]- "])(
  "resuming a second link after %j consumes only the final pair",
  async (prefix) => {
    const { seed, view, tr, type } = await editor(true);
    const task = prefix.startsWith("[b]");
    Object.assign(view.state.selection.$from, {
      depth: task ? 3 : 2,
      node: (d: number) => ({
        type: {
          name: task ? (d === -1 ? "listItem" : "bulletList") : "blockquote",
        },
      }),
    });
    const lead = prefix + "[old](https://a.example)",
      start = lead.length + 1;
    const more = "[paper](https://b.example";
    seed(lead + more);
    type(")");
    expect(tr.delete.mock.calls).toEqual([
      [start + 6, start + more.length],
      [start, start + 1],
    ]);
    expect(tr.addMark).toHaveBeenCalledWith(start, start + 5, {
      href: "https://b.example",
    });
  },
);
test.each(["[b]", "[!tip]", "[!info]-"])(
  "a hard break terminates the first %j marker line",
  async (marker) => {
    const { seed, view, tr, type } = await editor(true);
    const task = marker === "[b]";
    Object.assign(view.state.selection.$from, {
      depth: task ? 3 : 2,
      node: (d: number) => ({
        type: {
          name: task ? (d === -1 ? "listItem" : "bulletList") : "blockquote",
        },
      }),
    });
    const source = marker + "\uFFFC[paper](https://b.example";
    seed(
      source,
      { isText: true, nodeSize: marker.length, text: marker, marks: [] },
      { type: { name: "hardBreak" }, nodeSize: 1, marks: [] },
    );
    type(")");
    expect(tr.addMark).toHaveBeenCalledWith(
      marker.length + 2,
      marker.length + 7,
      { href: "https://b.example" },
    );
  },
);
test("highlight may span a native hyperlink but cannot start in its label or a raw target", async () => {
  const { seed, view, tr, type } = await editor(true);
  const hidden = {
    isText: true,
    nodeSize: 5,
    text: "paper",
    marks: [{ type: { name: "link" } }],
  };
  const left = "==Read ";
  seed(
    left + "paper now=",
    { isText: true, nodeSize: left.length, text: left, marks: [] },
    hidden,
  );
  type("=");
  expect(tr.addMark).toHaveBeenCalledWith(1, 15, "backgroundColor");
  tr.addMark.mockClear();
  seed("==tag end=", { ...hidden, text: "==tag" });
  type("=");
  seed("[a](https://a.example/==tag/x=");
  type("=");
  expect(tr.addMark).not.toHaveBeenCalled();
});

test.each(["[b] ", "[!tip] ", "[!summary]- "])(
  "a resumed escaped label closer after %j inserts only the literal parenthesis",
  async (prefix) => {
    const { seed, view, tr, type } = await editor(true);
    const task = prefix === "[b] ";
    Object.assign(view.state.selection.$from, {
      depth: task ? 3 : 2,
      node: (d: number) => ({
        type: {
          name: task ? (d === -1 ? "listItem" : "bulletList") : "blockquote",
        },
      }),
    });
    const source =
      prefix + "[old](https://a.example)[paper\\](https://b.example";
    seed(source);
    type(")");
    expect(tr.insertText).toHaveBeenCalledExactlyOnceWith(
      ")",
      source.length + 1,
      source.length + 1,
    );
    expect(tr.delete).not.toHaveBeenCalled();
    expect(tr.addMark).not.toHaveBeenCalled();
  },
);

test("inline code in an unfinished destination cannot expose a highlight shortcut", async () => {
  const { seed, tr, type } = await editor(true);
  const left = "[old](https://a.example/";
  seed(
    left + "v/==tag/x=",
    { isText: true, text: left, nodeSize: left.length, marks: [] },
    {
      isText: true,
      text: "v",
      nodeSize: 1,
      marks: [{ type: { name: "code" } }],
    },
  );
  expect(type("=")).toBe(left + "v/==tag/x==");
  expect(tr.delete).not.toHaveBeenCalled();
  expect(tr.addMark).not.toHaveBeenCalled();
});

test.each(["pa`per", "pa[[per"])(
  "highlight ignores source punctuation inside linked %j",
  async (label) => {
    const { seed, tr, type } = await editor(true);
    const left = "==Read ";
    seed(
      left + label + " now=",
      { isText: true, text: left, nodeSize: left.length, marks: [] },
      {
        isText: true,
        text: label,
        nodeSize: label.length,
        marks: [{ type: { name: "link" } }],
      },
    );
    type("=");
    expect(tr.addMark).toHaveBeenCalledExactlyOnceWith(
      1,
      10 + label.length,
      "backgroundColor",
    );
  },
);

test("preference refresh keeps the composing editor live until the next idle poll", async () => {
  const { view, notify, poll } = await editor(true);
  Object.assign(view, { composing: true });
  notify("obsidianlive.callouts");
  poll();
  expect(bindReading).toHaveBeenCalledOnce();
  Object.assign(view, { composing: false });
  poll();
  poll();
  expect(bindReading).toHaveBeenCalledTimes(2);
});

test.each(["code", "link"])(
  "a URL dollar before a %s mark cannot enable link or emphasis edits inside a title formula",
  async (name) => {
    const { seed, view, tr, type } = await editor(true);
    Object.assign(view.state.selection.$from, {
      depth: 2,
      node: () => ({ type: { name: "blockquote" } }),
    });
    const prefix = "[!tip] [old](https://a.example/$filter) ";
    const start = prefix.length + 3;
    const resume = (tail: string) =>
      seed(
        prefix + "v " + tail,
        { isText: true, text: prefix, nodeSize: prefix.length, marks: [] },
        { isText: true, text: "v", nodeSize: 1, marks: [{ type: { name } }] },
      );
    resume("$[A](t");
    type(")");
    expect
      .soft(tr.insertText)
      .toHaveBeenCalledExactlyOnceWith(")", start + 6, start + 6);
    resume("$a_i+b");
    expect(type("_")).toBe(prefix + "v $a_i+b_");
    expect(tr.delete).not.toHaveBeenCalled();
    expect(tr.addMark).not.toHaveBeenCalled();

    resume("[A](t");
    type(")");
    expect(tr.addMark).toHaveBeenCalledWith(start, start + 1, { href: "t" });
    resume("_ok");
    type("_");
    expect(tr.addMark).toHaveBeenCalledWith(start, start + 2, "italic");
  },
);

test.each(["code", "link", "strong", "plain"])(
  "a completed price alias with %s text protects raw TeX and allows later Markdown",
  async (name) => {
    const { seed, view, tr, type } = await editor(true);
    Object.assign(view.state.selection.$from, {
      depth: 2,
      node: () => ({ type: { name: "blockquote" } }),
    });
    const left = "[!tip] [[Evidence|";
    const prefix = left + "Value $5]] ";
    const start = prefix.length + 1;
    const resume = (tail: string) =>
      seed(
        prefix + tail,
        { isText: true, text: left, nodeSize: left.length, marks: [] },
        {
          isText: true,
          text: "Value",
          nodeSize: 5,
          marks: name === "plain" ? [] : [{ type: { name } }],
        },
      );

    resume("$[A](t");
    type(")");
    expect
      .soft(tr.insertText)
      .toHaveBeenCalledExactlyOnceWith(")", start + 6, start + 6);
    resume("$a_i+b");
    expect.soft(type("_")).toBe(prefix + "$a_i+b_");
    expect.soft(tr.delete).not.toHaveBeenCalled();
    expect.soft(tr.addMark).not.toHaveBeenCalled();

    resume("[A](t");
    type(")");
    expect(tr.addMark).toHaveBeenCalledWith(start, start + 1, { href: "t" });
    resume("a_i+b");
    type("_");
    expect(tr.addMark).toHaveBeenCalledWith(start + 1, start + 4, "italic");
  },
);

test.each([
  ["_left [[Evidence|", "Value", "]] outside", "_"],
  ["[[Evidence|", "Value", " _inside]] outside", "_"],
  ["_left ", "Value", " outside", "_"],
  ["_left [old](https://a.example/", "Value", ") outside", "_"],
  ["_left [[Evidence|", "Value", " $5]] $a$", "_"],
  ["_left [[Evidence|", "`", "]] end", "_"],
  ["*left ", "Value", " end$", "*"],
  ["`left ", "Value", " end$", "`"],
  ["~~left ", "Value", " now~", "~"],
])(
  "a formatting closer cannot reach back into %j across a native mark",
  async (before, text, after, key) => {
    const { seed, view, tr, type } = await editor(true);
    Object.assign(view.state.selection.$from, {
      depth: 2,
      node: () => ({ type: { name: "blockquote" } }),
    });
    const left = "[!tip] " + before;
    const source = left + text + after;
    seed(
      source,
      { isText: true, text: left, nodeSize: left.length, marks: [] },
      {
        isText: true,
        text,
        nodeSize: text.length,
        marks: [{ type: { name: "link" } }],
      },
    );
    type(key);
    expect(tr.insertText).toHaveBeenCalledExactlyOnceWith(
      key,
      source.length + 1,
      source.length + 1,
    );
    expect(tr.delete).not.toHaveBeenCalled();
    expect(tr.addMark).not.toHaveBeenCalled();
  },
);

test("a literal alias backtick cannot close code or suppress later prose formatting", async () => {
  const { seed, view, tr, type } = await editor(true);
  Object.assign(view.state.selection.$from, {
    depth: 2,
    node: () => ({ type: { name: "blockquote" } }),
  });
  const left = "[!tip] [[Evidence|",
    prefix = left + "Value ` $5]] ";
  const resume = (tail: string) =>
    seed(
      prefix + tail,
      { isText: true, text: left, nodeSize: left.length, marks: [] },
      {
        isText: true,
        text: "Value",
        nodeSize: 5,
        marks: [{ type: { name: "link" } }],
      },
    );
  resume("`$a_i+b");
  expect.soft(type("_")).toBe(prefix + "`$a_i+b_");
  expect.soft(tr.delete).not.toHaveBeenCalled();
  expect.soft(tr.addMark).not.toHaveBeenCalled();
  resume("a_i+b");
  type("_");
  expect(tr.addMark).toHaveBeenCalledWith(
    prefix.length + 2,
    prefix.length + 5,
    "italic",
  );
  resume("`abc");
  type("`");
  expect(tr.addMark).toHaveBeenCalledWith(
    prefix.length + 1,
    prefix.length + 4,
    "code",
  );
});

test.each([
  "[old](https://a.example) ($x+y$",
  "[old](https://a.example) (text",
])(
  "a completed target before separate prose leaves the closing parenthesis native in %j",
  async (source) => {
    const { seed, view, type } = await editor(true);
    Object.assign(view.state.selection.$from, {
      depth: 2,
      node: () => ({ type: { name: "blockquote" } }),
    });
    const text = "[!tip] " + source;
    seed(text);
    expect(type(")")).toBe(text + ")");
    expect(view.dispatch).not.toHaveBeenCalled();
  },
);

test.each([
  "[old](https://a.example)($x+y$",
  "[old](https://a.example/($x+y$",
  "[old](https://a.example/ (x $y$",
])(
  "a closing parenthesis stays guarded in ambiguous source %j",
  async (source) => {
    const { seed, view, tr, type } = await editor(true);
    Object.assign(view.state.selection.$from, {
      depth: 2,
      node: () => ({ type: { name: "blockquote" } }),
    });
    const text = "[!tip] " + source;
    seed(text);
    type(")");
    expect(tr.insertText).toHaveBeenCalledExactlyOnceWith(
      ")",
      text.length + 1,
      text.length + 1,
    );
    expect(tr.delete).not.toHaveBeenCalled();
  },
);

test.each([
  ["[!tip] `", "link", "m", "", "k"],
  ["`", "link", "m", "", "k"],
  ["", "link", "m", "", "k"],
  ["", "code", "m", "", "k"],
  ["`", "link", "x", " m", "k"],
  ["`", "code", "x", " m", "k"],
  ["", "link", "x", "y", "z"],
])(
  "text snippets leave protected input native after %j and %s(%s)%s + %s",
  async (left, name, text, right, key) => {
    const { seed, view, type, first } = await editor();
    first.resolve(
      JSON.stringify({
        snippets:
          snippets + '\n{trigger:"xyz",replacement:"value",options:"tA"}',
      }),
    );
    await first.promise;
    const before = left + text + right;
    seed(
      before,
      ...(left
        ? [{ isText: true, text: left, nodeSize: left.length, marks: [] }]
        : []),
      {
        isText: true,
        text,
        nodeSize: text.length,
        marks: [{ type: { name } }],
      },
    );
    expect(type(key)).toBe(before + key);
    expect(view.dispatch).not.toHaveBeenCalled();
  },
);

test.each(["`code` ", "[[Page|a`b]] ", "\\` "])(
  "a text snippet can follow %j",
  async (prefix) => {
    const { seed, type, tr } = await editor(true);
    seed(prefix);
    type("mk");
    expect(tr.replaceWith).toHaveBeenCalledExactlyOnceWith(
      prefix.length + 1,
      prefix.length + 2,
      "math",
    );
  },
);

test("a link inside closed code does not block a later text snippet", async () => {
  const { seed, type, tr } = await editor(true);
  seed(
    "`x` ",
    { isText: true, text: "`", nodeSize: 1, marks: [] },
    {
      isText: true,
      text: "x",
      nodeSize: 1,
      marks: [{ type: { name: "link" } }],
    },
  );
  type("mk");
  expect(tr.replaceWith).toHaveBeenCalledExactlyOnceWith(5, 6, "math");
});

test.each(["content", "owner", "sibling"])(
  "a passive %s change during debounce cannot request or redirect a native export",
  async (change) => {
    const { save, note, passive, parent, queue, debounce } = await editor();
    Object.assign(parent, { getNotes: () => [1, 3] });
    Object.assign(note, { getNote: () => "saved" });
    save();
    if (change === "content") Object.assign(note, { getNote: () => "other" });
    if (change === "owner") note.parentID = 4;
    if (change === "sibling") passive(3);
    debounce.resolve("");
    await new Promise((ok) => setTimeout(ok, 0));
    for (const job of queue.splice(0)) await job();
    expect(run).not.toHaveBeenCalled();
    expect(queue).toHaveLength(0);
  },
);

test("without a validated controller even raw true cannot add a toolbar or enqueue a save", async () => {
  const f = await editor(true, false, undefined, true);
  f.setExport(true);
  f.save();
  f.debounce.resolve("");
  await new Promise((ok) => setTimeout(ok, 0));
  expect(bindStatus).not.toHaveBeenCalled();
  expect(f.queue).toHaveLength(0);
  expect(f.type(" mk")).toBe(" m");
});
test("off and back on during debounce cannot replay the original save", async () => {
  const f = await editor(true);
  f.setExport(true);
  f.save();
  f.setExport(false);
  f.setExport(true);
  f.debounce.resolve("");
  await new Promise((ok) => setTimeout(ok, 0));
  for (const work of f.queue) await work();
  expect(run.mock.calls.map((c) => c[1])).toEqual(["check"]);
});

test.each([
  "unchanged",
  "closed",
  "reused",
  "switched back",
  "off",
  "detached",
  "pending",
])(
  "queued status navigation is bound to the original editor and match (%s)",
  async (change) => {
    const f = await editor(true, true);
    const target = {
      path: "/vault/Notes/paper.md",
      options: "test",
      identity: "library/ABCD1234",
    };
    run.mockImplementationOnce(
      async (_item, _action, _valid, _preview, matched) => {
        matched?.(target);
        return "Verified · paper.md";
      },
    );
    f.setExport(true);
    await new Promise((ok) => setTimeout(ok, 0));
    await f.queue.shift()!();
    const [, read, , , open] = vi.mocked(bindStatus).mock.calls.at(-1)!;
    expect(read()).toMatchObject({ filename: "paper.md", target });
    let visible = true;
    await open!(target, () => visible);
    const queued = f.queue.shift()!;
    run.mockClear();
    if (change === "closed") visible = false;
    if (change === "reused") f.instance.instanceID = "different";
    if (change === "switched back") {
      f.setSource("/elsewhere", true);
      f.setSource("/vault", true);
    }
    if (change === "off") f.setExport(false);
    if (change === "pending") f.save();
    if (change === "detached") {
      f.host.detach();
      detach = undefined;
    }
    await queued();
    if (change === "unchanged") {
      expect(run).toHaveBeenCalledExactlyOnceWith(
        f.parent,
        { open: target },
        expect.any(Function),
      );
      const valid = run.mock.calls[0][2];
      expect(valid()).toBe(true);
      visible = false;
      expect(valid()).toBe(false);
    } else expect(run).not.toHaveBeenCalled();
  },
);
