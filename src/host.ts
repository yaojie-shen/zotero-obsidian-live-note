import { Vault, citation, settings } from "./core/locator";
import { Note } from "./core/save";
import { Integration } from "./core/integration";
import { checkSync, outsideNotes } from "./core/persist";
import {
  childNotes,
  context,
  loadItem,
  stale,
  summary,
} from "./core/zotero-data";
declare function renderTemplate(json: string): string;
declare const Zotero: any, IOUtils: any, Services: any;
const base = "chrome://obsidianlivenote/content/";
const frames = new Map<HTMLElement, Pane>();
let vault: Vault | undefined,
  scanning: Promise<Vault> | undefined,
  section: string;
let nextAutomaticScan = 0;
function debug(message: string) {
  Zotero.debug("[ObsidianLiveNote] " + message);
}
export function existingTab(
  panes: Iterable<{ tab?: string; win: unknown; paths: string[] }>,
  win: unknown,
  path: string,
) {
  for (const pane of panes)
    if (pane.tab && pane.win === win && pane.paths[0] === path) return pane.tab;
}
let queue = Promise.resolve();
function serial(f: () => Promise<void>) {
  const task = queue.then(f);
  queue = task.catch((e) => Zotero.logError(e));
  return task;
}
function index(force = false) {
  if (scanning) return scanning;
  if (!force && vault) return Promise.resolve(vault);
  const next = new Vault(settings((k) => Zotero.Prefs.get(k)));
  return (scanning = next
    .scan(IOUtils)
    .then(() => {
      debug(
        next.config.root
          ? `vault indexed: ${next.paths.size} files, ${next.cite.size} citation keys, ${next.items.size} item keys`
          : "vault not configured",
      );
      return (vault = next);
    })
    .finally(() => (scanning = undefined)));
}
function launch(value: string) {
  if (/^zotero:\/\/(select|open-pdf|open)\//.test(value)) {
    const uri = Services.io.newURI(value);
    const ext = Services.io
      .getProtocolHandler("zotero")
      .wrappedJSObject?.getExtension(uri);
    if (ext) return ext.doAction(uri);
  }
  if (value.startsWith("file://"))
    return Zotero.launchFile(
      Zotero.File.pathToFile(decodeURIComponent(value.slice(7))),
    );
  if (/^(https?|obsidian|zotero):\/\//.test(value)) Zotero.launchURL(value);
}
class Pane {
  win: any;
  frame: HTMLIFrameElement;
  ui: any;
  note?: Note;
  paths: string[] = [];
  item: any;
  timer?: number;
  poll?: number;
  retry?: number;
  observer: MutationObserver;
  closed = false;
  generation = 0;
  busy = false;
  inspected = "";
  revision = 0;
  pending?: { path?: string };
  constructor(
    public body: HTMLElement,
    public tab?: string,
  ) {
    frames.set(body, this);
    const doc = body.ownerDocument,
      w: any = (this.win = doc.defaultView!);
    const frame = (this.frame = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "iframe",
    ) as HTMLIFrameElement);
    if (tab) frame.setAttribute("flex", "1");
    frame.style.cssText =
      "border:0;width:100%;display:block;min-width:0;" +
      (tab
        ? "height:100%;flex:1"
        : "height:clamp(360px,70vh,1200px);resize:vertical;overflow:auto");
    const onLoad = () => {
      if (this.closed || frame.contentDocument?.URL === "about:blank") return;
      frame.removeEventListener("load", onLoad);
      try {
        const ui = (frame.contentWindow as any)?.editor;
        if (!ui) throw Error("Editor failed to load");
        this.ui = ui;
        ui.connect({ action: this.action, asset: this.asset });
        if (this.tab) ui.tab();
        this.theme();
        debug(this.tab ? "tab mounted" : "pane mounted");
        this.poll = w.setInterval(() => {
          if (!doc.hidden && frame.getClientRects().length)
            this.sync("poll")?.then(() => this.inspect());
        }, 3000);
        w.addEventListener("focus", this.check);
        this.show(this.item, true);
      } catch (error) {
        this.error(error);
      }
    };
    frame.addEventListener("load", onLoad);
    this.observer = new w.MutationObserver(this.theme);
    this.observer.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["data-color-scheme", "theme", "data-theme", "class"],
    });
    frame.src = base + "editor.html";
    body.append(frame);
  }
  theme = () => {
    const root = this.body.ownerDocument.documentElement;
    this.ui?.theme(
      root.getAttribute("data-color-scheme") ||
        root.getAttribute("data-theme") ||
        root.getAttribute("theme") ||
        (root.classList.contains("dark") ? "dark" : ""),
    );
  };
  check = () => this.sync("poll")?.then(() => this.inspect());
  async inspect() {
    const n = this.note,
      item = this.item;
    if (this.closed || this.pending || !n || this.busy) return;
    try {
      const children = await childNotes(item, Zotero);
      const version = JSON.stringify([
        item.dateModified,
        children,
        this.revision,
      ]);
      if (
        version === this.inspected ||
        this.closed ||
        this.note !== n ||
        this.pending
      )
        return;
      const notes = await childNotes(item, Zotero, this.ui.markdown);
      if (this.closed || this.note !== n || this.pending) return;
      this.inspected = version;
      this.ui.badge(stale(n.text, item.dateModified, notes));
    } catch (e) {
      this.error(e);
    }
  }
  async importNote(create: boolean) {
    const n = this.note,
      item = this.item,
      v = vault,
      ticket = this.generation;
    if (
      this.busy ||
      this.closed ||
      this.pending ||
      !v ||
      !item ||
      create === !!n
    )
      return;
    const current = () =>
      !this.closed &&
      ticket === this.generation &&
      this.note === n &&
      vault === v;
    this.busy = true;
    this.win.clearTimeout(this.retry);
    this.ui.busy(true);
    this.ui.notice("");
    try {
      await this.sync("save");
      if (!current() || n?.dirty || n?.conflict) return;
      const previous = n?.base;
      if (previous !== undefined) checkSync(previous);
      const integration = new Integration(
        v,
        IOUtils,
        renderTemplate,
        (path) => {
          const file = Zotero.File.pathToFile(path);
          return file.exists() && file.isSymlink();
        },
      );
      const input = await context(item, Zotero, this.ui.markdown);
      if (!current()) return;
      await serial(async () => {
        if (!current()) return;
        if (!n) {
          const result = await integration.create(input, item.key);
          if (current())
            this.show(item, true, false, result.path, result.created);
          return;
        }
        const result = await integration.prepare(input, previous);
        if (result.text === undefined || !current()) return;
        await result.exportImages();
        const disk = await IOUtils.readUTF8(n.path);
        if (!current()) return;
        if (n.text !== previous || n.base !== previous || disk !== previous) {
          await n.sync("poll");
          if (current()) {
            if (!n.dirty && n.text !== previous)
              this.ui.load(this.paths, n.path, n.text);
            this.status();
            this.ui.notice(
              "Note changed during sync. Review it and try again.",
            );
          }
          return;
        }
        const changed = outsideNotes(n.text) !== outsideNotes(result.text);
        this.ui.apply(result.text);
        // CodeMirror presents LF. Keep the original bytes of retained blocks.
        n.refreshed(previous!, result.text);
        this.win.clearTimeout(this.timer);
        await n.sync("save");
        if (current()) {
          this.status();
          if (!n.conflict && !n.dirty && n.text === result.text)
            this.ui.notice(
              changed
                ? "Updated text outside persist blocks. Undo to restore the previous note."
                : "Synced from Zotero.",
              true,
            );
        }
      });
    } catch (e) {
      if (current()) this.ui.notice(String(e));
    } finally {
      this.busy = false;
      if (!this.closed) {
        this.ui.busy(false);
        this.inspected = "";
        void this.inspect();
      }
    }
  }
  error = (e: unknown) => {
    debug("pane error: " + e);
    Zotero.logError(e);
    if (!this.closed) this.ui?.status(String(e), this.note?.conflict);
  };
  status() {
    const n = this.note;
    if (!this.closed && n)
      this.ui.status(
        n.conflict ? "External update" : n.dirty ? "Unsaved" : "Saved",
        n.conflict,
      );
  }
  sync(action: Parameters<Note["sync"]>[0]) {
    const n = this.note;
    if (!n) return;
    return serial(async () => {
      const previous = n.text;
      await n.sync(action);
      if (!this.closed && this.note === n) {
        if (
          !n.dirty &&
          n.text !== previous &&
          this.ui.text() !== n.text.replace(/\r\n/g, "\n")
        ) {
          this.ui.load(this.paths, n.path, n.text);
          this.inspected = "";
        }
        this.status();
      }
    }).catch(this.error);
  }
  asset = async (ref: string) => {
    const path = this.note && vault?.asset(ref, this.note.path);
    if (!path || !/[.](png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(path))
      return "";
    const bytes = await IOUtils.read(path);
    let data = "";
    for (let i = 0; i < bytes.length; i += 32768)
      data += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return (
      "data:image/" +
      path
        .split(".")
        .pop()!
        .toLowerCase()
        .replace(/^jpg$/, "jpeg")
        .replace(/^svg$/, "svg+xml") +
      ";base64," +
      this.win.btoa(data)
    );
  };
  action = (name: string, value = "") => {
    const n = this.note;
    if (name === "create" || name === "refresh")
      return this.importNote(name === "create");
    if (name === "scan") return this.show(this.item, true, true, n?.path);
    if (!n) return;
    switch (name) {
      case "edit":
        this.revision++;
        n.edit(value);
        this.status();
        this.win.clearTimeout(this.timer);
        this.timer = this.win.setTimeout(() => this.sync("save"), 600);
        break;
      case "save":
        return this.sync(name);
      case "overwrite":
      case "reload":
        return this.sync(name)?.then(() => {
          if (this.pending && !this.closed && !n.dirty)
            this.show(this.item, true, false, this.pending.path);
        });
      case "choose":
        if (this.paths.includes(value))
          this.show(this.item, true, false, value);
        break;
      case "link":
        return launch(value);
      case "wiki":
        return launch(vault!.uri(value, true));
      case "open":
        return launch(vault!.uri(n.path));
      case "tab": {
        if (this.tab) return;
        return this.sync("save")?.then(() => {
          if (this.closed || this.note !== n || n.dirty) return;
          const tabs = this.win.Zotero_Tabs;
          const id = existingTab(frames.values(), this.win, n.path);
          if (id) return tabs.select(id);
          const t = tabs.add({
            type: "obsidianlivenote",
            data: { itemID: this.item.id },
            title: n.path.split("/").pop(),
            select: true,
            onClose: () => frames.get(t.container)?.dispose(),
          });
          const p = new Pane(t.container, t.id);
          p.paths = [n.path];
          p.item = this.item;
        });
      }
    }
  };
  show(
    item: any,
    force = false,
    rescan = false,
    preferred?: string,
    created = false,
  ) {
    if (!force && item?.id === this.item?.id) return;
    this.item = item;
    if (!this.ui || !item) return;
    const ticket = ++this.generation;
    this.pending = { path: preferred };
    this.win.clearTimeout(this.retry);
    this.ui.notice("");
    this.ui.badge(false);
    this.inspected = "";
    if (!this.note) this.ui.status("Indexing…");
    void (async () => {
      await this.sync("save");
      if (this.note?.dirty || this.closed || ticket !== this.generation) return;
      const v = await index(rescan);
      if (this.closed || ticket !== this.generation) return;
      await loadItem(item, "itemData");
      if (this.closed || ticket !== this.generation) return;
      const key = citation(item, Zotero.BetterBibTeX);
      const paths = this.tab ? this.paths : v.find(key, item.key);
      const file =
        preferred && paths.includes(preferred) ? preferred : paths[0];
      const n = file ? new Note(file, IOUtils) : undefined;
      await n?.sync("reload");
      if (this.closed || ticket !== this.generation || this.note?.dirty) return;
      const children = n ? [] : await childNotes(item, Zotero);
      if (this.closed || ticket !== this.generation || this.note?.dirty) return;
      this.pending = undefined;
      this.paths = paths;
      this.note = n;
      this.ui.load(paths, file || "", n?.text || "");
      if (n) {
        debug(`note loaded for item ${item.id} (${paths.length} matches)`);
        this.status();
        if (created) this.ui.writeHere();
        void this.inspect();
      } else {
        if (!rescan) debug(`no note for item ${item.id}`);
        this.ui.status(v.config.root ? "No match" : "Setup");
        this.ui.empty(key, v.config.root, summary(children));
        if (!rescan && v.config.root && !this.busy)
          this.retry = this.win.setTimeout(() => {
            if (
              this.closed ||
              ticket !== this.generation ||
              Date.now() < nextAutomaticScan
            )
              return;
            nextAutomaticScan = Date.now() + 30_000;
            this.show(item, true, true);
          }, 850);
      }
    })().catch(this.error);
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    this.win.clearTimeout(this.timer);
    this.win.clearTimeout(this.retry);
    this.win.clearInterval(this.poll);
    this.win.removeEventListener("focus", this.check);
    this.observer.disconnect();
    if (this.note?.dirty) this.sync("save");
    frames.delete(this.body);
    this.frame.remove();
  }
}
function target(item: any) {
  return item?.isRegularItem?.()
    ? item
    : item?.isAttachment?.() && item.parentItem?.isRegularItem?.()
      ? item.parentItem
      : null;
}
function mount({ body, item }: any) {
  const regular = target(item);
  if (regular) (frames.get(body) || new Pane(body)).show(regular);
}
function icon(which: string, size: number) {
  const path = base + "icons/obsidian-" + size;
  return {
    l10nID: "obsidian-live-note-" + which,
    icon: path + ".svg",
    darkIcon: path + "-dark.svg",
  };
}
export function start() {
  section = Zotero.ItemPaneManager.registerSection({
    paneID: "obsidian-live-note",
    pluginID: "obsidian-live-note@yaojie.local",
    sidenav: { ...icon("sidenav", 20), orderable: true },
    header: icon("header", 16),
    onItemChange: (args: any) => {
      const t = target(args.item);
      args.setEnabled(Boolean(t));
      if (t && frames.has(args.body)) mount(args);
      else if (!t) frames.get(args.body)?.sync("save");
    },
    onRender: mount,
    onAsyncRender: async (args: any) => mount(args),
    onDestroy: ({ body }: any) => frames.get(body)?.dispose(),
  });
  if (!section) throw Error("Zotero rejected the Obsidian Live Note section");
  debug("section registered: " + section);
}
export function unload(w: any) {
  for (const p of frames.values()) if (p.win === w) p.dispose();
}
export async function shutdown() {
  for (const p of [...frames.values()]) {
    p.dispose();
    if (p.tab) p.win.Zotero_Tabs.close(p.tab);
  }
  Zotero.ItemPaneManager.unregisterSection(section);
  await queue;
}
