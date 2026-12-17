import { mount } from "./native";
import { channel, fromPeer, type ToEditor, type ToHost } from "./protocol";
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
let vault: Vault | undefined, scanning: Promise<Vault> | undefined;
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
  token: string;
  ready = false;
  docID = 0;
  rpcID = 0;
  pingTimer?: number;
  requests = new Map<number, (result: string, error?: string) => void>();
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
    frame.setAttribute("flex", "1");
    frame.style.cssText =
      "border:0;width:100%;height:100%;display:block;min-width:0;min-height:0;flex:1";
    // Listen before attaching the frame. Gecko can omit the HTML load event
    // in XUL, and the first ready message may race frame initialization.
    w.addEventListener("message", this.onMessage);
    frame.addEventListener("load", this.ping, true);
    this.observer = new w.MutationObserver(this.theme);
    this.observer.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["data-color-scheme", "theme", "data-theme", "class"],
    });
    this.token = w.crypto.randomUUID();
    frame.src = base + "editor.html#" + this.token;
    body.append(frame);
    debug(`pane created (${tab ? "tab" : "sidebar"})`);
    const retry = (attempt: number) => {
      if (this.closed || this.ready) return;
      this.ping();
      if (attempt === 12) {
        this.iframeError("Editor did not respond to ping");
        return;
      }
      this.pingTimer = w.setTimeout(
        () => retry(attempt + 1),
        attempt === 1 ? 200 : 1000,
      );
    };
    this.pingTimer = w.setTimeout(() => retry(1), 100);
  }
  send(message: ToEditor) {
    // Never send note data or the session token to a navigated frame.
    if (!this.closed && this.frame.contentDocument?.URL === this.frame.src)
      this.frame.contentWindow?.postMessage(
        { channel, token: this.token, ...message },
        "*",
      );
  }
  ping = () => {
    if (!this.ready) this.send({ type: "ping" });
  };
  iframeError(message: string) {
    debug("iframe error: " + message);
    Zotero.logError(Error("[ObsidianLiveNote] iframe error: " + message));
  }
  onMessage = (event: MessageEvent<ToHost & { channel: string }>) => {
    if (
      this.closed ||
      !fromPeer(
        event,
        this.frame.contentWindow,
        this.token,
        "chrome://obsidianlivenote",
      )
    )
      return;
    const m = event.data;
    if (m.type === "error") return this.iframeError(m.message);
    if (m.type === "ready" && !this.ready) {
      this.ready = true;
      this.win.clearTimeout(this.pingTimer);
      this.frame.removeEventListener("load", this.ping, true);
      debug(`iframe ready (${this.tab ? "tab" : "sidebar"})`);
      if (this.tab) this.send({ type: "tab" });
      this.theme();
      this.poll = this.win.setInterval(() => {
        if (
          !this.body.ownerDocument.hidden &&
          this.frame.getClientRects().length
        )
          this.check();
      }, 3000);
      this.win.addEventListener("focus", this.check);
      this.show(this.item, true);
      return;
    }
    if (!this.ready) return;
    if (m.type === "rpcResult")
      return this.requests.get(m.id)?.(m.result, m.error);
    if (
      m.type === "loaded" &&
      m.docID === this.docID &&
      this.note &&
      !this.pending
    ) {
      debug(
        `note loaded: ${this.note.path.split("/").pop()} (item=${this.item.id}, matches=${this.paths.length}, chars=${this.note.text.length})`,
      );
    }
    if (m.type === "action" && m.docID === this.docID) {
      void this.action(m.name, m.value).catch(this.error);
    }
    if (m.type === "asset" && m.docID === this.docID) {
      void this.asset(m.ref)
        .catch(() => "")
        .then((src) => this.send({ type: "assetResult", id: m.id, src }));
    }
  };
  rpc(request: { method: "text" } | { method: "markdown"; html: string }) {
    if (this.closed) return Promise.reject(Error("Editor closed"));
    const id = ++this.rpcID;
    return new Promise<string>((resolve, reject) => {
      const timer = this.win.setTimeout(() => {
        this.requests.delete(id);
        reject(Error("Editor timed out: " + request.method));
      }, 10000);
      this.requests.set(id, (result, error) => {
        this.win.clearTimeout(timer);
        this.requests.delete(id);
        if (error) reject(Error(error));
        else resolve(result);
      });
      this.send({ type: "rpc", id, ...request });
    });
  }
  markdown = (html: string) => this.rpc({ method: "markdown", html });
  load(file: string, text: string) {
    this.send({
      type: "load",
      docID: ++this.docID,
      paths: this.paths,
      file,
      text,
    });
  }
  notice(message: string, canUndo = false) {
    this.send({ type: "notice", message, canUndo });
  }
  theme = () => {
    const root = this.body.ownerDocument.documentElement;
    if (this.ready)
      this.send({
        type: "theme",
        value:
          root.getAttribute("data-color-scheme") ||
          root.getAttribute("data-theme") ||
          root.getAttribute("theme") ||
          (root.classList.contains("dark") ? "dark" : ""),
      });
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
      const notes = await childNotes(item, Zotero, this.markdown);
      if (this.closed || this.note !== n || this.pending) return;
      this.inspected = version;
      this.send({
        type: "badge",
        value: stale(n.text, item.dateModified, notes),
      });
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
    this.send({ type: "busy", value: true });
    this.notice("");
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
      const input = await context(item, Zotero, this.markdown);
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
            if (!n.dirty && n.text !== previous) this.load(n.path, n.text);
            this.status();
            this.notice("Note changed during sync. Review it and try again.");
          }
          return;
        }
        const changed = outsideNotes(n.text) !== outsideNotes(result.text);
        this.send({ type: "apply", text: result.text });
        // CodeMirror presents LF. Keep the original bytes of retained blocks.
        n.refreshed(previous!, result.text);
        this.win.clearTimeout(this.timer);
        await n.sync("save");
        if (current()) {
          this.status();
          if (!n.conflict && !n.dirty && n.text === result.text)
            this.notice(
              changed
                ? "Updated text outside persist blocks. Undo to restore the previous note."
                : "Synced from Zotero.",
              true,
            );
        }
      });
    } catch (e) {
      if (current()) this.notice(String(e));
    } finally {
      this.busy = false;
      if (!this.closed) {
        this.send({ type: "busy", value: false });
        this.inspected = "";
        void this.inspect();
      }
    }
  }
  error = (e: unknown) => {
    if (this.closed) return;
    debug("pane error: " + e);
    Zotero.logError(e);
    this.send({
      type: "status",
      message: String(e),
      conflict: this.note?.conflict,
    });
  };
  status() {
    const n = this.note;
    if (!this.closed && n)
      this.send({
        type: "status",
        message: n.conflict ? "External update" : n.dirty ? "Unsaved" : "Saved",
        conflict: n.conflict,
      });
  }
  sync(action: Parameters<Note["sync"]>[0]) {
    const n = this.note;
    if (!n) return;
    return serial(async () => {
      const previous = n.text,
        revision = this.revision;
      await n.sync(action);
      if (!this.closed && this.note === n) {
        if (
          !n.dirty &&
          this.revision === revision &&
          n.text !== previous &&
          previous.replace(/\r\n/g, "\n") !== n.text.replace(/\r\n/g, "\n")
        ) {
          this.load(n.path, n.text);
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
  action = async (name: string, value = "") => {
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
    if (!this.ready || !item) return;
    const ticket = ++this.generation;
    this.pending = { path: preferred };
    this.win.clearTimeout(this.retry);
    this.notice("");
    this.send({ type: "badge", value: false });
    this.inspected = "";
    if (!this.note) this.send({ type: "status", message: "Indexing…" });
    void (async () => {
      // Drain any editor actions queued before the user switched items.
      if (this.note) {
        await this.rpc({ method: "text" });
        if (this.closed || ticket !== this.generation) return;
      }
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
      this.load(file || "", n?.text || "");
      if (n) {
        this.status();
        if (created) this.send({ type: "writeHere" });
        void this.inspect();
      } else {
        if (!rescan) debug(`no note for item ${item.id} (citekey=${key})`);
        this.send({
          type: "status",
          message: v.config.root ? "No match" : "Setup",
        });
        this.send({
          type: "empty",
          key,
          root: v.config.root,
          summary: summary(children),
        });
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
    this.win.clearTimeout(this.pingTimer);
    this.frame.removeEventListener("load", this.ping, true);
    this.win.removeEventListener("message", this.onMessage);
    for (const finish of this.requests.values()) finish("", "Editor closed");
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
// Zotero owns both decks' selectedIndex values (and maps them to hard-coded
// mode names). Keep those intact and share one editor across both sidebars.
const windows = new Map<any, () => void>();
export function start(w: any) {
  if (windows.has(w)) return;
  const detach = mount(w, serial, (path) =>
    Array.from(frames.values()).some(
      (p) => p.note?.path === path && (p.note.dirty || p.busy),
    ),
  );
  const doc: Document = w.document;
  const body = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
  body.style.cssText = "position:fixed;z-index:5;overflow:hidden;display:none";
  body.id = "obsidian-live-page";
  doc.documentElement.append(body);
  let current: HTMLElement | undefined;
  const cleanups: (() => void)[] = [];
  const refreshers: (() => void)[] = [];
  // XUL keeps background tabs laid out. ResizeObserver alone cannot tell
  // when the library is covered by a reader or full-width editor tab.
  const tabs = Zotero.Notifier.registerObserver(
    {
      notify(action: string) {
        if (action === "select") for (const refresh of refreshers) refresh();
      },
    },
    ["tab"],
    "ObsidianLiveNote",
  );
  const update = () => {
    for (const nav of doc.querySelectorAll<any>(
      "#zotero-view-item-sidenav, #zotero-context-pane-sidenav",
    )) {
      const library = nav.id === "zotero-view-item-sidenav";
      const deck = doc.getElementById(
        library ? "zotero-item-pane-content" : "zotero-context-pane-deck",
      );
      const notes = nav.querySelector(".highlight-notes-active");
      if (!deck || !notes || nav.querySelector(".obsidian-live-nav")) continue;
      const wrapper = doc.createElementNS(
        body.namespaceURI,
        "div",
      ) as HTMLElement;
      wrapper.className = "pin-wrapper obsidian-live-nav";
      const button = doc.createElementNS(
        body.namespaceURI,
        "button",
      ) as HTMLButtonElement;
      button.className = "btn";
      button.title = "Obsidian Live Note";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", body.id);
      button.setAttribute("data-l10n-id", "obsidian-live-note-sidenav");
      button.style.cssText =
        'background-image:url("' +
        base +
        'icons/obsidian-20.svg");background-position:center;background-repeat:no-repeat;background-size:20px;border:0';
      wrapper.append(button);
      // Native render toggles the divider immediately preceding Notes.
      notes.after(wrapper);
      let previousVisibility: string | undefined;
      const reveal = () => {
        if (previousVisibility === undefined) return;
        deck.style.visibility = previousVisibility;
        previousVisibility = undefined;
      };

      const refresh = () => {
        const item = target(nav.container?.item);
        const valid = !!item && (!library || (deck as any).selectedIndex === 1);
        wrapper.hidden = !valid;
        const rect = deck.getBoundingClientRect();
        const active =
          current === deck &&
          library === (w.Zotero_Tabs.selectedID === "zotero-pane") &&
          valid &&
          rect.width > 0 &&
          rect.height > 0 &&
          !nav.hidden &&
          !nav._collapsed;
        if (current === deck) {
          if (active) {
            Object.assign(body.style, {
              display: "block",
              left: rect.left + "px",
              top: rect.top + "px",
              width: rect.width + "px",
              height: rect.height + "px",
            });
            (frames.get(body) || new Pane(body)).show(item);
          } else {
            if (body.style.display !== "none") {
              body.style.display = "none";
              frames.get(body)?.sync("save");
            }
            if (!valid) current = undefined;
          }
        }
        if (active && previousVisibility === undefined) {
          previousVisibility = deck.style.visibility;
          deck.style.visibility = "hidden";
        } else if (!active) reveal();
        wrapper.classList.toggle("highlight", active);
        button.setAttribute("aria-selected", String(active));
      };
      const leave = (e: Event) => {
        if (
          (e as MouseEvent).button !== 0 ||
          current !== deck ||
          !(e.target as Element).closest("[data-pane]")
        )
          return;
        current = undefined;
        body.style.display = "none";
        frames.get(body)?.sync("save");
        refresh();
      };
      button.onclick = () => {
        if (nav._contextNotesPaneVisible) nav._contextNotesPaneVisible = false;
        if (nav._collapsed) nav._collapsed = false;
        current = deck;
        refresh();
      };
      nav.addEventListener("click", leave, true);
      const resize = new w.ResizeObserver(refresh);
      resize.observe(deck);
      resize.observe(nav);
      w.addEventListener("resize", refresh);
      const observer = new w.MutationObserver(refresh);
      observer.observe(deck, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["selectedIndex", "selectedindex"],
      });
      observer.observe(nav, { attributes: true, attributeFilter: ["hidden"] });
      refresh();
      refreshers.push(refresh);
      cleanups.push(() => {
        observer.disconnect();
        resize.disconnect();
        w.removeEventListener("resize", refresh);
        nav.removeEventListener("click", leave, true);
        reveal();
        wrapper.remove();
      });
      if (cleanups.length === 2) init.disconnect();
    }
  };
  const init = new w.MutationObserver(update);
  init.observe(doc.documentElement, { childList: true, subtree: true });
  update();
  windows.set(w, () => {
    detach();
    init.disconnect();
    Zotero.Notifier.unregisterObserver(tabs);
    for (const cleanup of cleanups) cleanup();
    body.remove();
  });
}
export function unload(w: any) {
  for (const p of frames.values()) if (p.win === w) p.dispose();
  windows.get(w)?.();
  windows.delete(w);
}
export async function shutdown() {
  for (const p of [...frames.values()]) {
    p.dispose();
    if (p.tab) p.win.Zotero_Tabs.close(p.tab);
  }
  for (const w of windows.keys()) unload(w);
  await queue;
}
