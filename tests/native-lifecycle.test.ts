import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { mount } from "../src/native";
import { bindInput } from "../src/native/input";
import { bindReading } from "../src/native/reading";

vi.mock("../src/native/input", () => ({ bindInput: vi.fn(() => vi.fn()) }));
vi.mock("../src/native/reading", () => ({ bindReading: vi.fn(() => vi.fn()) }));

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("an interactive editor binds before LaTeX settings settle, without a second bind", async () => {
  let release!: (value: string) => void;
  const pending = new Promise<string>((ok) => {
    release = ok;
  });
  const readUTF8 = vi.fn(() => pending);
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
      registerObserver: vi.fn(),
      unregisterObserver: vi.fn(),
    },
    Notifier: { registerObserver: vi.fn(), unregisterObserver: vi.fn() },
    Promise: { delay: async () => {} },
    debug: vi.fn(),
  };
  vi.stubGlobal("Zotero", z);
  vi.stubGlobal("renderTemplate", vi.fn());
  vi.stubGlobal("IOUtils", { exists: async () => true, readUTF8 });
  const w = createWindow(
    '<div id="zotero-item-pane-content"><note-editor id="zotero-note-editor"></note-editor></div>',
  );
  const iframe = createWindow(
    '<div class="primary-editor"></div>',
    "resource://zotero/note-editor/editor.html",
  );
  const d = iframe.document;
  d.head.append = d.head.appendChild;
  const instance = { instanceID: "test" };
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
  try {
    await vi.waitFor(() => expect(readUTF8).toHaveBeenCalledOnce());
    expect(bindReading).toHaveBeenCalledOnce();
    const style = d.querySelector("#olv-native");
    expect(style).toBeTruthy();
    expect(d.documentElement.classList.contains("olv-preview")).toBe(true);
    release(JSON.stringify({ snippets: "[]", mathPreviewEnabled: false }));
    await vi.waitFor(() =>
      expect(d.documentElement.classList.contains("olv-preview")).toBe(false),
    );
    expect(bindReading).toHaveBeenCalledOnce();
    expect(bindInput).toHaveBeenCalledOnce();
    expect(d.querySelector("#olv-native")).toBe(style);
  } finally {
    host.detach();
    release("{}");
  }
  expect(d.querySelector("#olv-native")).toBeNull();
});
