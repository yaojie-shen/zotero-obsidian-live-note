import { bindReading } from "./reading";
import { localize, msg } from "./locale";
import { catalog, config, safePath } from "./catalog";
import { exporter, type Command } from "./export";
import { bindInput } from "./input";
import { fallback, snippets } from "./latex";
declare const Zotero: any, IOUtils: any;
declare function renderTemplate(s: string): string;
const log = (s: string) => Zotero.debug("[ObsidianLiveNote] " + s);
const enabled = (key: string) =>
  Zotero.Prefs.get("obsidianlive." + key) !== false;
const html = "http://www.w3.org/1999/xhtml";
const features = [
  "style",
  "markdown",
  "latex",
  "fraction",
  "matrix",
  "brackets",
  "preview",
  "links",
  "papers",
  "export",
];
type Status = { text: string; preview?: string; warning?: boolean };
const status = new Map<number, Status>();
// Retain a short-lived ID after detach for Zotero saveSync on tab changes.
const editors = new Map<
  string,
  { id: number; system: boolean; owner: Window }
>();
const jobs = new Map<number, { owner: Window }>();
let epoch = 0;
const displays = new Set<() => void>();
function show(id: number, value: Status) {
  status.set(id, value);
  if (status.size > 64) status.delete(status.keys().next().value!);
  log("native " + id + " " + value.text);
  for (const update of displays) update();
}
export function mount(
  win: any,
  serial: (f: () => Promise<void>) => Promise<void>,
) {
  const doc: Document = win.document,
    files = catalog(Zotero, IOUtils);
  const run = exporter({
    z: Zotero,
    io: IOUtils,
    win,
    catalog: files,
    render: renderTemplate,
  });
  let disposed = false;
  let activeRoot = config(Zotero).root;
  let vaultVersion = 0;
  // Check both boundaries of the serial queue. A change away and back
  // must not revive an action intended for the previous binding.
  function vaultGuard() {
    const version = vaultVersion,
      root = activeRoot;
    return () =>
      !disposed && version === vaultVersion && config(Zotero).root === root;
  }
  function schedule(parent: any, save = false) {
    if (!enabled("export") || !parent?.isRegularItem() || !config(Zotero).root)
      return;
    const id = parent.id,
      token = { owner: win },
      start = epoch,
      sameVault = vaultGuard();
    // A read-only check must never displace a pending native save.
    if (!save && jobs.has(id)) return;
    jobs.set(id, token);
    const valid = () =>
      sameVault() &&
      start === epoch &&
      jobs.get(id) === token &&
      enabled("export");
    show(id, { text: save ? msg("Export pending…") : msg("Checking…") });
    void Zotero.Promise.delay(save ? 850 : 30).then(() => {
      if (!valid()) return;
      return serial(async () => {
        if (!valid()) return;
        let preview: string | undefined;
        try {
          const text = await run(
            parent,
            save ? "save" : "check",
            valid,
            (s) => (preview = s),
          );
          if (valid()) show(id, { text });
        } catch (e) {
          if (valid())
            show(id, {
              text: msg("Paused · ") + String(e).replace(/^Error: /, ""),
              warning: true,
              preview,
            });
        } finally {
          if (valid()) jobs.delete(id);
        }
      });
    });
  }
  const views = new Map<
    any,
    { doc: Document; instance: string; clean: () => void; paint: () => void }
  >();
  const observer = Zotero.Notifier.registerObserver(
    {
      notify(event: string, _type: string, ids: number[], extra: any) {
        if (!enabled("export") || !["modify", "add"].includes(event)) return;
        for (const id of ids) {
          const instance = extra?.[id]?.noteEditorID;
          if (!instance) continue;
          const source = editors.get(instance);
          if (!source || source.owner !== win) continue;
          if ((source.id && source.id !== id) || source.system) continue;
          const note = Zotero.Items.get(id);
          if (note?.isNote() && !note.deleted && note.parentID)
            schedule(note.parentItem, true);
        }
      },
    },
    ["item"],
    "ObsidianNativeNotes",
  );
  const defaults = {
    ...fallback,
    options: {} as { mathPreviewEnabled?: boolean },
  };
  // An unresolved preference must not authorize a document edit.
  let suite: typeof defaults | undefined;
  let settingsVersion = 0;
  function updatePreview(d: Document) {
    d.documentElement.classList.toggle(
      "olv-preview",
      !!suite &&
        enabled("latex") &&
        enabled("preview") &&
        suite.options.mathPreviewEnabled !== false,
    );
  }
  async function settings() {
    const version = ++settingsVersion;
    const root = config(Zotero).root;
    suite = undefined;
    let next = defaults;
    const current = () =>
      !disposed && version === settingsVersion && root === config(Zotero).root;
    try {
      if (!root || !enabled("latex")) return;
      const path = safePath(
        root,
        root + "/.obsidian/plugins/obsidian-latex-suite/data.json",
        files.symlink,
        true,
      );
      if (!(await IOUtils.exists(path)) || !current()) return;
      const text = await IOUtils.readUTF8(path);
      if (!current()) return;
      const data = JSON.parse(text);
      const parsed =
        data.snippetsEnabled === false
          ? snippets("[]")
          : snippets(data.snippets, data.snippetVariables);
      next = { ...parsed, options: data };
      log(
        "LaTeX Suite " +
          next.rules.length +
          "/" +
          next.total +
          " literal snippets",
      );
    } catch (e) {
      if (current()) log("LaTeX Suite: " + e);
    } finally {
      // Only this read may publish its rules or the missing/error defaults.
      // Keep the reader and input handlers bound without replaying input.
      if (current()) {
        suite = next;
        for (const view of views.values()) updatePreview(view.doc);
      }
    }
  }
  let css = "";
  function connect(editor: any, d: Document, instance: string) {
    const child = editor.item,
      parent = child.parentItem;
    if (!status.has(parent.id) && enabled("export") && config(Zotero).root)
      status.set(parent.id, { text: msg("Checking…") });
    const style = d.createElement("style");
    style.id = "olv-native";
    style.textContent = css;
    d.head.append(style);
    d.documentElement.classList.toggle("olv-style", enabled("style"));
    updatePreview(d);
    const bar = doc.createElementNS(html, "div") as HTMLElement;
    bar.className = "olv-native-status";
    bar.style.cssText =
      "flex:none;min-width:0;contain:inline-size;padding:4px 12px;font:11px/1.45 system-ui;overflow-wrap:anywhere;color:var(--fill-secondary);border-top:1px solid var(--fill-quarternary)";
    bar.setAttribute("role", "status");
    let lastStatus: Status | undefined;
    let scrollFrame = 0;
    const paint = () => {
      const value = status.get(parent.id);
      if (!bar.isConnected || (value === lastStatus && bar.childNodes.length))
        return;
      lastStatus = value;
      // If an expanded warning shrinks the viewport below a visible caret,
      // move only the native scroller. Never focus an editor or reset a
      // reading position when the user has scrolled away from the caret.
      const scroller = d.querySelector<HTMLElement>(".editor-core");
      const selection = d.getSelection();
      if (
        value?.warning &&
        scroller &&
        d.hasFocus() &&
        selection?.isCollapsed &&
        selection.rangeCount
      ) {
        const range = selection.getRangeAt(0);
        const caret = range.getBoundingClientRect(),
          bounds = scroller.getBoundingClientRect();
        if (caret.bottom >= bounds.top && caret.top <= bounds.bottom + 2) {
          win.cancelAnimationFrame(scrollFrame);
          scrollFrame = win.requestAnimationFrame(() => {
            scrollFrame = win.requestAnimationFrame(() => {
              if (!bar.isConnected || !d.hasFocus() || !scroller.isConnected)
                return;
              const gap =
                range.getBoundingClientRect().bottom +
                12 -
                scroller.getBoundingClientRect().bottom;
              if (gap > 0) scroller.scrollTop += gap;
            });
          });
        }
      }
      bar.replaceChildren();
      const label = doc.createElementNS(html, "span");
      label.textContent =
        "Obsidian · " + (value?.text || msg("Choose a vault in Settings."));
      bar.append(label);
      label.style.cssText =
        "display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
      label.title = label.textContent;
      if (value?.warning) {
        label.style.color = "var(--fill-primary)";
        label.style.fontWeight = "500";
        label.style.whiteSpace = "normal";
        if (value.preview) {
          const hint = doc.createElementNS(html, "div");
          hint.textContent = msg(
            "Back up edits, then compare the text between the two protected blocks.",
          );
          bar.append(hint);
        }
        function button(text: string, click: () => void) {
          const b = doc.createElementNS(html, "button");
          b.textContent = text;
          b.style.cssText = "margin:4px 6px 2px 0;font:inherit";
          b.addEventListener("click", click);
          bar.append(b);
        }
        if (value.preview)
          button(msg("Copy proposed text"), () =>
            Zotero.Utilities.Internal.copyTextToClipboard(value.preview),
          );
        button(msg("Recheck"), () => schedule(parent));
      }
    };
    if (enabled("export")) {
      editor._iframe.after(bar);
      paint();
    }
    editors.set(instance, { id: child.id, system: false, owner: win });
    const track = (e: MessageEvent) => {
      if (
        e.source !== d.defaultView ||
        e.data?.instanceID !== instance ||
        e.data.message?.action !== "update"
      )
        return;
      const info = editors.get(instance);
      if (info) info.system = !!e.data.message.system;
    };
    d.defaultView!.addEventListener("message", track, true);
    const unbindReading =
      enabled("links") || enabled("papers")
        ? bindReading(d, files, enabled, log)
        : () => {};
    const unbind = ["markdown", "latex", "links", "papers"].some(enabled)
      ? bindInput(d, files, enabled, () => suite, log)
      : () => {};
    views.set(editor, {
      doc: d,
      instance,
      paint,
      clean() {
        win.cancelAnimationFrame(scrollFrame);
        unbind();
        unbindReading();
        d.defaultView?.removeEventListener("message", track, true);
        bar.remove();
        style.remove();
        d.documentElement.classList.remove("olv-style", "olv-preview");
        const entry = editors.get(instance);
        if (entry) {
          void Zotero.Promise.delay(10000).then(() => {
            if (editors.get(instance) === entry) editors.delete(instance);
          });
        }
      },
    });
    schedule(parent);
  }
  function refresh(reset = false) {
    if (disposed || !css) return;
    const live = new Set<any>();
    for (const ed of doc.querySelectorAll<any>(
      "#zotero-item-pane-content note-editor#zotero-note-editor, #zotero-context-pane-deck notes-context note-editor",
    )) {
      const d = ed._iframe?.contentDocument,
        item = ed.item,
        instance = ed.getCurrentInstance?.()?.instanceID;
      if (
        !["style", "markdown", "latex", "links", "papers", "export"].some(
          enabled,
        ) ||
        !item?.isNote?.() ||
        !item.parentItem?.isRegularItem?.() ||
        !instance ||
        d?.URL !== "resource://zotero/note-editor/editor.html" ||
        d.defaultView?.wrappedJSObject?._currentEditorInstance?.instanceID !==
          instance ||
        !d.querySelector(".primary-editor")
      )
        continue;
      live.add(ed);
      const old = views.get(ed);
      if (!reset && old?.doc === d && old?.instance === instance) continue;
      old?.clean();
      connect(ed, d, instance);
    }
    for (const [ed, v] of views)
      if (!live.has(ed)) {
        v.clean();
        views.delete(ed);
      }
  }
  const paint = () => {
    for (const v of views.values()) v.paint();
  };
  displays.add(paint);
  function cancelExports() {
    epoch++;
    jobs.clear();
    status.clear();
  }
  function sourceChanged() {
    const next = config(Zotero).root;
    if (next === activeRoot) return;
    activeRoot = next;
    vaultVersion++;
    files.invalidateVault();
    cancelExports();
    void settings();
    refresh(true);
  }
  const prefs = features.map((key) =>
    Zotero.Prefs.registerObserver("obsidianlive." + key, () => {
      if (key === "export") cancelExports();
      if (key === "latex") void settings();
      refresh(true);
    }),
  );
  for (const pref of ["obsidianlive.sourcedir", "mdbc.sourcedir"])
    prefs.push(Zotero.Prefs.registerObserver(pref, sourceChanged));
  void settings();
  void Promise.all([
    Zotero.File.getResourceAsync(
      "chrome://obsidianlivenote/content/native.css",
    ),
    localize(Zotero),
  ]).then(([s]) => {
    css = s;
    refresh();
  });
  // A reused iframe can already accept clicks before the next lifecycle
  // poll. Bind on the editor's own ready message. Keep polling for removal
  // and for hosts that don't forward subframe events to the chrome window.
  function initialized(e: MessageEvent) {
    if (
      e.source === e.target &&
      (e.target as Window)?.document?.URL ===
        "resource://zotero/note-editor/editor.html" &&
      e.data?.message?.action === "initialized"
    )
      refresh();
  }
  win.addEventListener("message", initialized, true);
  const timer = win.setInterval(() => refresh(), 250);
  function command(parent: any, action: Command) {
    const title = "Obsidian Live Note";
    const sameVault = vaultGuard();
    const valid = () => sameVault() && !win.closed;
    void serial(async () => {
      if (!valid()) return;
      try {
        const text = await run(parent, action, valid);
        if (text && valid()) Zotero.alert(win, title, text);
      } catch (error) {
        if (valid())
          Zotero.alert(win, title, String(error).replace(/^Error: /, ""));
      }
    });
  }
  function detach() {
    disposed = true;
    for (const [id, job] of jobs) if (job.owner === win) jobs.delete(id);
    win.clearInterval(timer);
    win.removeEventListener("message", initialized, true);
    displays.delete(paint);
    for (const id of prefs) Zotero.Prefs.unregisterObserver(id);
    for (const v of views.values()) v.clean();
    Zotero.Notifier.unregisterObserver(observer);
    if (!displays.size) {
      epoch++;
      jobs.clear();
      status.clear();
      editors.clear();
    }
  }
  return { command, detach };
}
