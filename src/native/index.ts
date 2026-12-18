import { bindCalloutInput } from "./callout-input";
import { bindReading } from "./reading";
import { localize, msg } from "./locale";
import { catalog, config, ExportPaused, safePath } from "./catalog";
import { exporter, type Command } from "./export";
import { bindStatus, type Status } from "./status";
import { bindInput } from "./input";
import { fallback, snippets } from "./latex";
declare const Zotero: any, IOUtils: any;
declare function renderTemplate(s: string): string;
const log = (s: string) => Zotero.debug("[ObsidianLiveNote] " + s);
const enabled = (key: string) =>
  Zotero.Prefs.get("obsidianlive." + key) !== false;
const features = [
  "style",
  "checkboxes",
  "callouts",
  "slash",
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
const status = new Map<number, Status>();
// Retain a short-lived ID after detach for Zotero saveSync on tab changes.
const editors = new Map<
  string,
  { id: number; system: boolean; owner: Window }
>();
const jobs = new Map<number, { owner: Window }>();
let epoch = 0;
const displays = new Set<(retry?: ReadonlySet<number>) => void>();
let exportContext: { root: string; active: boolean } | undefined;

// Preferences notify each window separately. Only the first observer for
// a change may discard shared jobs, before any window queues fresh checks.
function syncExportContext(root: string) {
  const active = enabled("export");
  if (exportContext?.root !== root || exportContext.active !== active) {
    exportContext = { root, active };
    epoch++;
    jobs.clear();
    status.clear();
  }
}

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
  syncExportContext(activeRoot);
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
    show(id, {
      kind: "pending",
      filename: status.get(id)?.filename,
      text: save ? msg("Export pending…") : msg("Checking…"),
    });
    void Zotero.Promise.delay(save ? 850 : 30).then(() => {
      if (!valid()) return;
      return serial(async () => {
        if (!valid()) return;
        let preview: string | undefined, filename: string | undefined;
        try {
          const text = await run(
            parent,
            save ? "save" : "check",
            valid,
            (s) => (preview = s),
            (name) => (filename = name),
          );
          if (!text)
            throw new ExportPaused(
              msg("File or editor changed. Review and retry."),
            );
          if (valid())
            show(id, {
              kind: text.startsWith(msg("Exported · "))
                ? "exported"
                : "verified",
              text,
              filename,
            });
        } catch (e) {
          if (valid()) {
            const failed = !(e instanceof ExportPaused);
            show(id, {
              kind: failed ? "failed" : "paused",
              text:
                msg(failed ? "Export failed · " : "Paused · ") +
                String(e).replace(/^Error: /, ""),
              filename,
              preview,
            });
          }
        } finally {
          if (valid()) jobs.delete(id);
        }
      });
    });
  }
  const views = new Map<
    any,
    {
      doc: Document;
      instance: string;
      pendingReset?: boolean;
      clean: () => void;
      paint: () => void;
    }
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
      status.set(parent.id, { kind: "pending", text: msg("Checking…") });
    const style = d.createElement("style");
    style.id = "olv-native";
    style.textContent = css;
    d.head.append(style);
    d.documentElement.classList.toggle("olv-style", enabled("style"));
    updatePreview(d);
    const toolbar = enabled("export")
      ? bindStatus(
          d,
          () => status.get(parent.id),
          () => schedule(parent),
          (text) => Zotero.Utilities.Internal.copyTextToClipboard(text),
        )
      : undefined;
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
    const unbindReading = ["links", "papers", "checkboxes", "callouts"].some(
      enabled,
    )
      ? bindReading(d, files, enabled, log)
      : () => {};
    const shortcuts = ["slash", "markdown", "latex", "links", "papers"].some(
      enabled,
    );
    const unbind =
      shortcuts || enabled("checkboxes") || enabled("callouts")
        ? bindInput(d, files, enabled, () => suite, log, shortcuts)
        : () => {};
    const unbindCallouts = enabled("callouts")
      ? bindCalloutInput(d, log)
      : () => {};
    // Closing a PDF tab can invalidate the whole editor compartment before
    // the next refresh. Release its document and widgets while still live.
    const hide = () => {
      const binding = views.get(editor);
      if (binding?.doc !== d) return;
      views.delete(editor);
      binding.clean();
    };
    d.defaultView!.addEventListener("pagehide", hide);
    views.set(editor, {
      doc: d,
      instance,
      paint: () => toolbar?.paint(),
      clean() {
        d.defaultView?.removeEventListener("pagehide", hide);
        toolbar?.clean();
        unbind();
        unbindCallouts();
        unbindReading();
        d.defaultView?.removeEventListener("message", track, true);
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
    const active = [
      "style",
      "checkboxes",
      "callouts",
      "slash",
      "markdown",
      "latex",
      "links",
      "papers",
      "export",
    ].some(enabled);
    for (const ed of doc.querySelectorAll<any>(
      "#zotero-item-pane-content note-editor#zotero-note-editor, #zotero-context-pane-deck notes-context note-editor",
    )) {
      const d = ed._iframe?.contentDocument,
        item = ed.item,
        instance = ed.getCurrentInstance?.()?.instanceID;
      if (
        !item?.isNote?.() ||
        !item.parentItem?.isRegularItem?.() ||
        !instance ||
        d?.URL !== "resource://zotero/note-editor/editor.html" ||
        !d.querySelector(".primary-editor")
      )
        continue;
      const current = d.defaultView?.wrappedJSObject?._currentEditorInstance;
      if (current?.instanceID !== instance) continue;
      const old = views.get(ed);
      if (old && old.doc === d && old.instance === instance) {
        // Replacing decorations can discard a live preedit before Gecko
        // commits it. Retry on the existing poll, only for this editor.
        old.pendingReset ||= reset;
        if (
          (active && !old.pendingReset) ||
          current._editorCore?.view?.composing
        ) {
          live.add(ed);
          continue;
        }
      }
      if (!active) continue;
      live.add(ed);
      old?.clean();
      connect(ed, d, instance);
    }
    for (const [ed, v] of views)
      if (!live.has(ed)) {
        v.clean();
        views.delete(ed);
      }
  }
  const paint = (retry?: ReadonlySet<number>) => {
    for (const [editor, v] of views) {
      const parent = retry && editor.item?.parentItem;
      if (retry?.has(parent?.id)) schedule(parent);
      else v.paint();
    }
  };
  displays.add(paint);
  function sourceChanged() {
    const next = config(Zotero).root;
    if (next === activeRoot) return;
    activeRoot = next;
    syncExportContext(activeRoot);
    vaultVersion++;
    files.invalidateVault();
    void settings();
    refresh(true);
  }
  const prefs = features.map((key) =>
    Zotero.Prefs.registerObserver("obsidianlive." + key, () => {
      if (key === "export") syncExportContext(activeRoot);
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
    const abandoned = new Set<number>();
    for (const [id, job] of jobs)
      if (job.owner === win) {
        jobs.delete(id);
        abandoned.add(id);
      }
    win.clearInterval(timer);
    win.removeEventListener("message", initialized, true);
    displays.delete(paint);
    for (const id of prefs) Zotero.Prefs.unregisterObserver(id);
    for (const v of views.values()) v.clean();
    Zotero.Notifier.unregisterObserver(observer);
    // Only surviving editors for the same parent can take over. Always
    // recheck read-only, even when a cancelled job was a save.
    if (abandoned.size) for (const update of displays) update(abandoned);
    if (!displays.size) {
      exportContext = undefined;
      epoch++;
      jobs.clear();
      status.clear();
      editors.clear();
    }
  }
  return { command, detach };
}
