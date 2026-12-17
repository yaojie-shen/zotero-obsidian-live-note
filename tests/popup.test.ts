import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { catalog, config, type Reference } from "../src/native/catalog";
import { bindReading } from "../src/native/reading";

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");
const name = "Sample Topic";
const path = "/vault/" + name + ".md";
const rows = [{ name, path, rel: name }];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (e: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function fixture() {
  const z = {
    Prefs: {
      get: (key: string) =>
        key === "obsidianlive.sourcedir" ? "/vault" : undefined,
    },
    File: { pathToFile: () => ({ isSymlink: () => false }) },
  };
  const io = {
    getChildren: vi.fn(async () => [path]),
    stat: async () => ({ type: "regular", lastModified: 0, size: 1 }),
    readUTF8: vi.fn(async () => ""),
  };
  return { z, io, files: catalog(z, io) };
}

test("a strict export check primes display even without a parent match, but never authorizes opening", async () => {
  vi.useFakeTimers();
  const { z, files, io } = fixture();
  await expect(
    files.match({ ...config(z), customFilter: true, filter: /^other/ }, "library/ABCDEFGH", "", []),
  ).rejects.toThrow();
  expect(files.displayReferences()).toEqual(rows);
  expect(io.getChildren).toHaveBeenCalledTimes(1);
  io.getChildren.mockResolvedValue([path, "/vault/docs/" + name + ".md"]);
  expect(await files.references()).toHaveLength(2);
  expect(files.displayReferences()).toHaveLength(2);
  vi.advanceTimersByTime(20001);
  const pending = files.displayReferences();
  expect(files.displayReferences()).toBe(pending);
  expect(await pending).toHaveLength(2);
  expect(io.getChildren).toHaveBeenCalledTimes(3);
  expect(io.readUTF8).not.toHaveBeenCalled();
});

test("an invalidated walk cannot overwrite a newer display result", async () => {
  const { files, io } = fixture();
  const old = deferred<string[]>();
  io.getChildren.mockReturnValueOnce(old.promise).mockResolvedValueOnce([]);
  const stale = files.displayReferences();
  files.invalidateLinks();
  expect(await files.displayReferences()).toEqual([]);
  old.resolve([path]);
  await stale;
  expect(files.displayReferences()).toEqual([]);
});

function editor(lookup: () => Reference[] | Promise<Reference[]>) {
  const { z, files } = fixture();
  vi.stubGlobal("Zotero", z);
  const getNames = vi
    .spyOn(files, "displayReferences")
    .mockImplementation(lookup);
  const w = createWindow(
    '<div class="editor-core"><a>Demo</a></div><div class="link-popup"><div class="link"><a></a></div><button>Edit</button></div>',
  );
  const doc = w.document,
    node = doc.querySelector("a"),
    card = doc.querySelector(".link-popup"),
    anchor = card.querySelector("a");
  // Domino has no layout, dataset, MutationObserver or editor instance.
  anchor.dataset = {};
  doc.head.append = doc.head.appendChild;
  node.getBoundingClientRect = node.parentNode.getBoundingClientRect = () => ({
    left: 10,
    right: 40,
    top: 40,
    bottom: 360,
    width: 320,
    height: 320,
  });
  const popup = { node, href: "" };
  const view = { dom: node, state: { link$: { popup } } };
  w.wrappedJSObject = { _currentEditorInstance: { _editorCore: { view } } };
  w.cancelAnimationFrame = vi.fn();
  w.setTimeout = setTimeout;
  w.clearTimeout = clearTimeout;
  let update!: () => void;
  w.MutationObserver = class {
    constructor(fn: () => void) {
      update = fn;
    }
    observe() {}
    disconnect() {}
  };
  const dispose = bindReading(doc, files, () => true, vi.fn());
  const select = (href: string) => {
    popup.href = href;
    anchor.setAttribute("href", href);
    update();
  };
  return { card, anchor, getNames, select, dispose, update };
}

test("the native mutation callback labels the existing card synchronously and restores it on reuse", () => {
  const { select, card, anchor, getNames, dispose } = editor(() => rows);
  const edit = card.querySelector("button");
  select(name);
  expect(card.classList.contains("olv-native-link")).toBe(true);
  expect(anchor.dataset.alias).toBe("Shown as Demo");
  expect(card.querySelector("button")).toBe(edit);
  select("https://example.org");
  expect(card.className).toBe("link-popup");
  expect(anchor.hasAttribute("aria-label")).toBe(false);
  select("zotero://select/library/items/ABCD1234");
  expect(getNames).toHaveBeenCalledOnce();
  dispose();
});

test.each(["timeout", "switch", "detach", "error", "success"])(
  "only the current unresolved local popup waits (%s)",
  async (action) => {
    vi.useFakeTimers();
    const task = deferred<Reference[]>();
    const { select, card, dispose } = editor(() => task.promise);
    select(name);
    expect(card.classList.contains("olv-pending")).toBe(true);
    if (action === "timeout") vi.advanceTimersByTime(120);
    if (action === "switch") select("https://example.org");
    if (action === "detach") dispose();
    if (action === "error") task.reject(new Error("offline"));
    else task.resolve(rows);
    await Promise.resolve();
    expect(card.classList.contains("olv-pending")).toBe(false);
    expect(card.classList.contains("olv-native-link")).toBe(
      action === "success",
    );
    if (action !== "detach") dispose();
    expect(card.className).toBe("link-popup");
  },
);

test("a transient URL input cannot flash, while Edit remains immediate", () => {
  const { card, anchor, getNames, select, update, dispose } = editor(
    () => rows,
  );
  const parent = anchor.parentNode;
  const input = card.ownerDocument.createElement("input");
  parent.replaceChild(input, anchor);
  select(name);
  expect(card.classList.contains("olv-pending")).toBe(true);
  expect(getNames).not.toHaveBeenCalled();
  parent.replaceChild(anchor, input);
  update();
  expect(card.classList.contains("olv-native-link")).toBe(true);
  parent.replaceChild(input, anchor);
  update();
  update();
  expect(card.className).toBe("link-popup");
  expect(getNames).toHaveBeenCalledOnce();
  dispose();
});
