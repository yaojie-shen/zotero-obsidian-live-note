import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { catalog, config, type Reference } from "../src/native/catalog";
import { bindReading } from "../src/native/reading";

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");
const name = "Blue Glass Orb";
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
      get: (key: string): string | undefined =>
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
    files.match(config(z), "library/ABCDEFGH", "", []),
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

function editor(
  lookup: () => Reference[] | Promise<Reference[]>,
  existing = false,
) {
  const { z, files } = fixture();
  vi.stubGlobal("Zotero", z);
  const getNames = vi
    .spyOn(files, "displayReferences")
    .mockImplementation(lookup);
  const w = createWindow(
    '<div class="editor-core"><a>Orb</a></div><div class="link-popup"><div class="link"><a></a></div><button>Edit</button></div>',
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
  const popup = { node, href: existing ? name : "", edit: false };
  if (existing) anchor.setAttribute("href", name);
  const view = { dom: node, focus: vi.fn(), state: { link$: { popup } } };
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
  const create = doc.createElement.bind(doc);
  doc.createElement = (tag: string) => {
    const el = create(tag);
    el.append = el.appendChild;
    el.replaceChildren = () => {
      el.textContent = "";
    };
    return el;
  };
  const dispose = bindReading(doc, files, () => true, vi.fn());
  const select = (href: string) => {
    popup.href = href;
    (card.querySelector(".link a") ?? anchor).setAttribute("href", href);
    update();
  };
  const replaceAnchor = () => {
    const next = doc.createElement("a");
    next.dataset = {};
    next.setAttribute("href", popup.href);
    card
      .querySelector(".link")
      .replaceChild(next, card.querySelector(".link").firstChild);
    update();
    return next;
  };
  const escape = () => {
    const e = new w.Event("keydown", { bubbles: true, cancelable: true });
    Object.assign(e, { key: "Escape" });
    doc.dispatchEvent(e);
    return e.defaultPrevented;
  };
  return {
    escape,
    z,
    files,
    w,
    doc,
    view,
    card,
    anchor,
    getNames,
    select,
    dispose,
    update,
    popup,
    replaceAnchor,
  };
}

// Keep DOM selection, ProseMirror selection, the frame and native
// teardown independent so either ordering can be forced synchronously.
function handoff() {
  const env = editor(() => rows);
  const { doc, w, card, view, update } = env;
  const events = (type: string, target = doc) =>
    target.dispatchEvent(new w.Event(type, { bubbles: true }));
  const frames = new Map<number, () => void>();
  let id = 0;
  w.requestAnimationFrame = (fn: () => void) => {
    frames.set(++id, fn);
    return id;
  };
  w.cancelAnimationFrame = (n: number) => frames.delete(n);
  const frame = () => {
    for (const [n, fn] of [...frames]) {
      frames.delete(n);
      fn();
    }
  };
  const host = view.dom.parentNode;
  view.dom = host;
  const raw = "[[Second|Same]]";
  const elements = [2, 25].map((start) => {
    const el = doc.createElement("span");
    el.className = "olv-wiki";
    el.dataset = { start: String(start), source: raw };
    el.textContent = "Same";
    el.getBoundingClientRect = host.getBoundingClientRect;
    host.appendChild(el);
    return el;
  });
  const selection = {
    rangeCount: 1,
    focusNode: elements[0].lastChild,
    anchorNode: elements[0].firstChild,
    anchorOffset: 1,
    isCollapsed: true,
  };
  doc.getSelection = () => selection;
  const textBetween = vi.fn((a: number, b: number): string =>
    [2, 25].includes(a) && b === a + raw.length ? raw : "",
  );
  const model = {
    from: 14,
    to: 14,
    empty: true,
    toJSON: () => ({ type: "text" }),
  };
  Object.assign(view, { editable: true });
  Object.assign(view.state, {
    doc: { textBetween, content: { size: 48 } },
    selection: model,
  });
  const move = (i: number) => {
    selection.anchorNode = elements[i].firstChild;
    model.from = model.to = Number(elements[i].dataset.start) + raw.length - 5;
  };
  const click = (i = 0) => {
    move(i);
    events("click", elements[i]);
  };
  const remove = () => {
    card.remove();
    update();
  };
  const literal = () => doc.querySelector(".olv-card");
  const append = vi.fn((n: any) => doc.body.appendChild(n));
  doc.body.append = append;
  env.select(name);
  return {
    ...env,
    events,
    frame,
    elements,
    selection,
    model,
    move,
    click,
    remove,
    literal,
    textBetween,
    append,
  };
}

test.each(["remove first", "frame first", "delayed removal", "state reset"])(
  "a literal handoff consumes one click (%s)",
  (order) => {
    const h = handoff();
    h.click();
    if (order !== "remove first") h.frame();
    if (order === "state reset") {
      h.popup.edit = true;
      h.update();
    }
    h.events("selectionchange");
    if (order === "delayed removal") h.frame();
    expect(!!h.literal()).toBe(false);
    h.remove();
    h.frame();
    h.update();
    h.frame();
    expect(h.literal()?.querySelector("button").textContent).toContain(
      "Second",
    );
    expect(h.literal()?.querySelectorAll("button")).toHaveLength(3);
    expect(h.append).toHaveBeenCalledOnce();
    expect(h.view.focus).not.toHaveBeenCalled();
    expect(h.getNames).toHaveBeenCalledOnce();
    h.dispose();
  },
);

test.each([
  "away",
  "offset",
  "expanded",
  "model range",
  "new document",
  "new native card",
  "label",
  "other editor",
  "input",
  "beforeinput",
  "blur",
  "removed",
  "source",
  "position",
  "model",
  "competing menu",
  "dispose",
])("pending literal cannot reopen after %s", (reason) => {
  const h = handoff();
  h.click();
  h.frame();
  const el = h.elements[0];
  if (reason === "away") h.move(1);
  if (reason === "offset") h.selection.anchorOffset++;
  if (reason === "expanded") h.selection.isCollapsed = false;
  if (reason === "model range") h.model.to++;
  if (reason === "new document")
    Object.assign(h.view.state, { doc: { textBetween: h.textBetween } });
  if (reason === "label") el.textContent = "Changed";
  if (reason === "new native card") {
    const next = h.card.cloneNode(true);
    next.querySelector("a").dataset = {};
    h.card.parentNode.replaceChild(next, h.card);
    h.update();
    next.remove();
  }
  if (reason === "other editor")
    h.w.wrappedJSObject._currentEditorInstance._editorCore.view = {};
  if (reason === "input" || reason === "beforeinput") h.events(reason);
  if (reason === "blur") h.events("blur", h.w);
  if (reason === "removed") el.remove();
  if (reason === "source") el.dataset.source = "[[Wrong|Same]]";
  if (reason === "position") el.dataset.start = "25";
  if (reason === "model") h.textBetween.mockReturnValue("changed");
  if (reason === "competing menu") {
    const menu = h.doc.createElement("div");
    menu.className = "olv-menu";
    h.doc.body.appendChild(menu);
  }
  if (reason === "dispose") h.dispose();
  h.events("selectionchange");
  if (reason === "away") h.move(0);
  h.remove();
  h.frame();
  h.doc.querySelector(".olv-menu")?.remove();
  h.update();
  expect(!!h.literal()).toBe(false);
  expect(h.append).not.toHaveBeenCalled();
  if (reason !== "dispose") h.dispose();
});

test.each(["before", "after", "missing cancel before", "missing cancel after"])(
  "Escape cancels literal intent even with native popup (%s)",
  (mode) => {
    const h = handoff();
    const cancel = vi.fn();
    if (!mode.startsWith("missing")) Object.assign(h.popup, { cancel });
    h.click();
    if (!mode.endsWith("before")) h.frame();
    expect(h.escape()).toBe(!mode.startsWith("missing"));
    if (!mode.startsWith("missing")) expect(cancel).toHaveBeenCalledOnce();
    h.remove();
    h.frame();
    h.update();
    expect(!!h.literal()).toBe(false);
    h.dispose();
  },
);

test("the last of two identical labels owns the handoff", () => {
  const h = handoff();
  h.click();
  h.frame();
  h.click(1);
  h.frame();
  h.remove();
  h.frame();
  expect(h.literal()).toBeTruthy();
  expect(h.textBetween).toHaveBeenLastCalledWith(25, 40);
  expect(h.append).toHaveBeenCalledOnce();
  h.dispose();
});

test("the native mutation callback labels the existing card synchronously and restores it on reuse", () => {
  const { select, card, anchor, getNames, dispose } = editor(() => rows);
  const edit = card.querySelector("button");
  select(name);
  expect(card.classList.contains("olv-native-link")).toBe(true);
  expect(anchor.dataset.alias).toBe("Shown as Orb");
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

test.each(["warm", "deferred"])(
  "a reused card resolves B after its initial input (%s)",
  async (mode) => {
    const task = deferred<Reference[]>();
    const second = { name: "Second", rel: "Second", path: "/vault/Second.md" };
    const { card, anchor, getNames, select, popup, replaceAnchor, dispose } =
      editor(() => rows);
    select(name);
    getNames.mockImplementation(() =>
      mode === "warm" ? [second] : task.promise,
    );
    const node = anchor.ownerDocument.createElement("a");
    node.textContent = "Another";
    node.getBoundingClientRect = popup.node.getBoundingClientRect;
    popup.node.parentNode.appendChild(node);
    popup.node = node;
    anchor.parentNode.replaceChild(
      anchor.ownerDocument.createElement("input"),
      anchor,
    );
    select(second.name);
    expect(card.className).toContain("olv-pending");
    const b = replaceAnchor();
    if (mode === "deferred") {
      expect(card.className).toContain("olv-pending");
      task.resolve([second]);
      await task.promise;
    }
    expect(b.dataset.title).toBe("Obsidian note · Second");
    expect(b.dataset.alias).toBe("Shown as Another");
    expect(getNames).toHaveBeenCalledTimes(2);
    dispose();
  },
);

test("replacing a pending anchor at 110 ms preserves the 120 ms deadline", () => {
  vi.useFakeTimers();
  const task = deferred<Reference[]>();
  const { card, getNames, select, replaceAnchor, dispose } = editor(
    () => task.promise,
  );
  select(name);
  vi.advanceTimersByTime(110);
  replaceAnchor();
  vi.advanceTimersByTime(9);
  expect(card.className).toContain("olv-pending");
  vi.advanceTimersByTime(1);
  expect(card.className).toBe("link-popup");
  expect(getNames).toHaveBeenCalledOnce();
  dispose();
});

test("a timed-out selection stays native after the cache warms and the anchor changes", async () => {
  vi.useFakeTimers();
  const task = deferred<Reference[]>();
  const { card, getNames, select, replaceAnchor, dispose } = editor(
    () => task.promise,
  );
  select(name);
  vi.advanceTimersByTime(120);
  task.resolve(rows);
  await task.promise;
  getNames.mockReturnValue(rows);
  const b = replaceAnchor();
  expect(card.className).toBe("link-popup");
  expect(b.dataset.title).toBeUndefined();
  expect(getNames).toHaveBeenCalledOnce();
  dispose();
});

test.each(["warm", "deferred"])(
  "a replacement uses the original selection's result (%s)",
  async (mode) => {
    const task = deferred<Reference[]>();
    const { card, getNames, select, replaceAnchor, dispose } = editor(() =>
      mode === "warm" ? rows : task.promise,
    );
    select(name);
    getNames.mockReturnValue([]);
    const b = replaceAnchor();
    task.resolve(rows);
    await task.promise;
    expect(card.className).toContain("olv-native-link");
    expect(b.dataset.alias).toBe("Shown as Orb");
    expect(getNames).toHaveBeenCalledOnce();
    dispose();
  },
);

test("binding late preserves a visible native popup until the selection changes", () => {
  const { card, getNames, select, replaceAnchor, dispose } = editor(
    () => rows,
    true,
  );
  replaceAnchor();
  expect(getNames).not.toHaveBeenCalled();
  expect(card.className).toBe("link-popup");
  select("https://example.org");
  select(name);
  expect(card.className).toContain("olv-native-link");
  dispose();
});

test("an explicit Edit on a new selection bypasses pending treatment", () => {
  const { popup, card, anchor, getNames, select, dispose } = editor(() => rows);
  popup.edit = true;
  anchor.parentNode.replaceChild(
    anchor.ownerDocument.createElement("input"),
    anchor,
  );
  select(name);
  expect(card.className).toBe("link-popup");
  expect(getNames).not.toHaveBeenCalled();
  dispose();
});

test("an expired scan cannot return A after the effective root becomes B", async () => {
  vi.useFakeTimers();
  const { files, io, z } = fixture();
  expect(await files.displayReferences()).toEqual(rows);
  vi.advanceTimersByTime(20001);
  const walk = deferred<string[]>();
  io.getChildren.mockReturnValueOnce(walk.promise);
  const pending = files.displayReferences();
  z.Prefs.get = (key) =>
    key === "obsidianlive.sourcedir" ? "/other" : undefined;
  walk.resolve([path]);
  expect(await pending).toEqual([]);
});

test("a completion scan cannot return stale rows across a vault switch", async () => {
  const { files, io, z } = fixture();
  const walk = deferred<string[]>();
  io.getChildren.mockReturnValueOnce(walk.promise);
  const pending = files.entries();
  z.Prefs.get = (key) =>
    key === "obsidianlive.sourcedir" ? "/other" : undefined;
  walk.resolve([path]);
  expect(await pending).toEqual([]);
});

test("Escape retires a pending lookup before a delayed native cancellation", async () => {
  const task = deferred<Reference[]>();
  const { card, popup, select, escape, update, dispose } = editor(
    () => task.promise,
  );
  const cancel = vi.fn();
  Object.assign(popup, { cancel });
  select(name);
  expect(escape()).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  task.resolve(rows);
  await task.promise;
  update();
  expect(card.className).not.toContain("olv-native-link");
  card.remove();
  update();
  dispose();
});

test("Escape stays native when the host has no cancel method", () => {
  const { select, escape, dispose } = editor(() => rows);
  select(name);
  expect(escape()).toBe(false);
  dispose();
});

test.each([
  "https://example.org",
  "zotero://select/library/items/ABCD1234",
  "Missing",
])("a reused tall card hands off native bounds for %s", (href) => {
  const { card, popup, select, dispose } = editor(() => rows);
  const doc = card.ownerDocument,
    container = doc.createElement("div");
  container.className = "popup-container";
  doc.body.appendChild(container);
  container.appendChild(card);
  Object.defineProperty(container, "offsetWidth", { value: 305 });
  container.getBoundingClientRect = () => ({ left: 0, top: -550, width: 305 });
  const scroller = popup.node.parentNode;
  scroller.scrollTop = 591;
  scroller.getBoundingClientRect = () => ({
    left: 0,
    top: 41,
    bottom: 320,
    height: 279,
    width: 320,
  });
  popup.node.getBoundingClientRect = () => ({
    top: 96,
    bottom: 113,
    left: 120,
    right: 170,
  });
  Object.defineProperties(card, {
    offsetWidth: {
      get: () => (card.classList.contains("olv-native-link") ? 304 : 270),
    },
    offsetHeight: {
      get: () => (card.classList.contains("olv-native-link") ? 124 : 36),
    },
  });
  select(name);
  card.style.top = "512px";
  card.style.left = "2px";
  select(href);
  expect(card.style.top).toBe("600px");
  expect(card.style.left).toBe("11px");
  expect(card.classList.contains("olv-native-link")).toBe(false);
  dispose();
});

test.each([300, -300])(
  "timeout after scrolling %i px keeps the native controls anchored in the document",
  async (delta) => {
    vi.useFakeTimers();
    const task = deferred<Reference[]>();
    const { card, popup, select, dispose } = editor(() => task.promise);
    const container = card.ownerDocument.createElement("div");
    container.className = "popup-container";
    card.ownerDocument.body.appendChild(container);
    container.appendChild(card);
    Object.defineProperty(container, "offsetWidth", { value: 305 });
    Object.defineProperties(card, {
      offsetWidth: { value: 270 },
      offsetHeight: { value: 36 },
    });
    const scroller = popup.node.parentNode;
    scroller.scrollTop = 591;
    scroller.getBoundingClientRect = () => ({
      top: 41,
      bottom: 320,
      height: 279,
    });
    popup.node.getBoundingClientRect = () => {
      const top = 96 + 591 - scroller.scrollTop;
      return { left: 120, right: 170, top, bottom: top + 17 };
    };
    card.classList.add("popup-top");
    card.style.top = "600px";
    select("Missing");
    expect(card.classList.contains("olv-pending")).toBe(true);
    scroller.scrollTop += delta;
    vi.advanceTimersByTime(120);
    expect(card.style.top).toBe("600px");
    expect(card.classList.contains("popup-top")).toBe(true);
    expect(card.classList.contains("olv-pending")).toBe(false);
    scroller.scrollTop = 591;
    task.resolve([]);
    await task.promise;
    expect(parseInt(card.style.top) + 41 - scroller.scrollTop).toBe(50);
    expect(card.style.left).toBe("11px");
    dispose();
  },
);

test("a primary Cmd press reserves only a current literal, leaving opening to click", () => {
  const h = handoff();
  const press = (node = h.elements[0], props = {}) => {
    const event = new h.w.Event("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    Object.assign(event, { button: 0, metaKey: true, ...props });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  };
  h.move(1);
  expect(press()).toBe(true);
  expect(h.literal()).toBeNull();
  expect(press(h.doc.querySelector("a"))).toBe(false);
  for (const props of [
    { metaKey: false },
    { button: 2 },
    { shiftKey: true },
    { altKey: true },
  ])
    expect(press(h.elements[0], props)).toBe(false);
  h.selection.isCollapsed = false;
  expect(press()).toBe(false);
  h.selection.isCollapsed = true;
  h.elements[0].textContent = "Other";
  expect(press()).toBe(false);
  h.elements[0].textContent = "Same";
  h.textBetween.mockReturnValue("stale");
  expect(press()).toBe(false);
  h.textBetween.mockReturnValue("[[Second|Same]]");
  h.dispose();
  expect(press()).toBe(false);
});

test("the opening edge and its IME preedit stay outside source editing", () => {
  const h = handoff();
  const opening = h.doc.createElement("span");
  opening.className = "olv-syntax olv-open";
  opening.dataset = { start: "2" };
  h.view.dom.insertBefore(opening, h.elements[0]);
  const move = (text: string, offset: number) => {
    opening.textContent = text;
    h.selection.anchorNode = opening.firstChild;
    h.selection.anchorOffset = offset;
    h.events("selectionchange");
    return h.doc.head.querySelector("style").textContent;
  };
  expect(move("[[", 1)).toContain('data-start="2"');
  expect(move("[[", 0)).toBe("");
  expect(move("林[[", 1)).toBe("");
  expect(move("林间[[", 2)).toBe("");
  expect(move("[[", 2)).toBe("");
  const target = h.doc.createElement("span");
  target.className = "olv-syntax";
  target.dataset = { start: "2" };
  target.textContent = "Second|";
  h.view.dom.insertBefore(target, h.elements[0]);
  expect(move("[[", 2)).toContain('data-start="2"');
  expect(move("[[", 0)).toBe("");
  h.selection.anchorNode = target.firstChild;
  h.events("selectionchange");
  expect(h.doc.head.querySelector("style").textContent).toContain(
    'data-start="2"',
  );
  h.dispose();
});

test.each([
  "range",
  "node",
  "drag",
  "dragstart",
  "away",
  "late",
  "edit",
  "stale",
  "ime",
  "missing",
])("a modifier click only opens a stable literal once (%s)", async (mode) => {
  const h = handoff();
  const launchURL = vi.fn();
  Object.assign(h.z, { launchURL });
  const entry = { name: "Second", rel: "Second", path: "/vault/Second.md" };
  const result = deferred<Reference[]>();
  const lookup = vi
    .spyOn(h.files, "references")
    .mockReturnValue(result.promise);
  h.selection.isCollapsed = false;
  Object.assign(h.model, {
    from: 25,
    to: 28,
    empty: false,
    anchor: 28,
    head: 25,
  });
  if (mode === "node") h.model.toJSON = () => ({ type: "node" });
  if (mode === "ime") Object.assign(h.view, { composing: true });
  const send = (type: string, target = h.elements[0], props = {}) => {
    const e = new h.w.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, {
      button: 0,
      metaKey: true,
      clientX: 8,
      clientY: 10,
      ...props,
    });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const handled = send("mousedown", h.elements[0], {
    metaKey: mode !== "late",
  });
  expect(handled).toBe(!["node", "ime", "late"].includes(mode));
  if (mode === "drag") send("mousemove", h.elements[0], { clientX: 32 });
  if (mode === "dragstart") send("dragstart");
  if (mode === "edit") h.textBetween.mockReturnValue("edited");
  send("mouseup", h.elements[mode === "away" ? 1 : 0]);
  send("click");
  send("click");
  if (mode === "stale") Object.assign(h.view.state, { doc: {} });
  result.resolve(mode === "missing" ? [] : [entry]);
  await result.promise;
  expect(lookup).toHaveBeenCalledTimes(
    ["range", "stale", "missing"].includes(mode) ? 1 : 0,
  );
  expect(launchURL).toHaveBeenCalledTimes(mode === "range" ? 1 : 0);
  if (mode === "range")
    expect(launchURL).toHaveBeenCalledWith(
      "obsidian://open?path=%2Fvault%2FSecond.md",
    );
  expect(h.model).toMatchObject({ anchor: 28, head: 25 });
  h.dispose();
});

test("unconfigured vault leaves wikilinks plain and skips native link vault lookups", () => {
  const z = {
    Prefs: { get: () => "" },
    File: { pathToFile: () => ({ isSymlink: () => false }) },
  };
  const io = {
    getChildren: vi.fn(async () => [path]),
    stat: async () => ({ type: "regular", lastModified: 0, size: 1 }),
    readUTF8: vi.fn(async () => ""),
  };
  const files = catalog(z, io);
  expect(files.configured()).toBe(false);
  vi.stubGlobal("Zotero", { ...z, debug: vi.fn() });
  vi.stubGlobal("into", (v: object) => ({ wrappedJSObject: v }));
  vi.stubGlobal("expose", (fn: Function) => fn);
  const w = createWindow("<body><div class='primary-editor'></div></body>");
  const doc = w.document;
  const spans: any[] = [];
  class FakeDecoration {
    static inline(a: number, b: number, attrs: object) {
      spans.push([a, b, attrs]);
      return { a, b, attrs };
    }
  }
  const view: any = {
    dom: doc.querySelector(".primary-editor"),
    editable: true,
    docView: { outerDeco: [new FakeDecoration()] },
    props: {},
    setProps(p: any) {
      view.props = p;
    },
    state: {
      search$: { decorations: { constructor: { create: (_m: any, s: any) => s } } },
      doc: {
        descendants(fn: (node: any, pos: number, parent: any) => void) {
          fn(
            {
              type: { name: "text", spec: {} },
              isText: true,
              text: "See [[Topic]] and [[@paper]]",
              marks: [],
            },
            1,
            {},
          );
        },
      },
    },
  };
  w.wrappedJSObject = { _currentEditorInstance: { _editorCore: { view } }, Array };
  const dispose = bindReading(doc, files, () => true, vi.fn());
  view.props.decorations();
  expect(spans).toEqual([]);
  expect(io.getChildren).not.toHaveBeenCalled();
  dispose();
});
