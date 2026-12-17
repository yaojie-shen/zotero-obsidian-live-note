import { msg } from "./locale";
import {
  literals,
  localLink,
  nativeLink,
  nativeTarget,
  resolveNote,
  type Wiki,
} from "./links";
import { config, safePath, type Catalog, type Reference } from "./catalog";
import { obsidianURI } from "../core/locator";
import type { Enabled } from "./input";

declare function into(value: object, w: any): any;
declare function expose(fn: Function, w: any): any;
declare const Zotero: any;

// Use the editor's own Decoration classes. Inline decorations are transient
// views of the original Markdown. They never participate in saves or undo.
function decorate(view: any, w: any, enabled: Enabled) {
  const Decoration = view.docView?.outerDeco?.[0]?.constructor;
  const SetType = view.state.search$?.decorations?.constructor;
  if (!Decoration?.inline || !SetType?.create || view.props.decorations)
    return () => {};
  let last: any, decorations: any;
  const compute = expose(() => {
    try {
      const model = view.state.doc;
      if (last === model) return decorations;
      const spans = new w.wrappedJSObject.Array();
      function span(a: number, b: number, attrs: object) {
        spans.push(Decoration.inline(a, b, into(attrs, w)));
      }
      model.descendants((node: any, pos: number) => {
        node = node.wrappedJSObject || node;
        if (node.type.spec.code || node.type.name.startsWith("math"))
          return false;
        if (
          !node.isText ||
          !node.text.includes("[[") ||
          node.marks.some((m: any) => ["link", "code"].includes(m.type.name))
        )
          return;
        for (const link of literals(node.text)) {
          if (
            !enabled(
              link.target.split("/").pop()!.startsWith("@")
                ? "papers"
                : "links",
            )
          )
            continue;
          const from = pos + link.start,
            to = from + link.raw.length;
          const a = to - 2 - link.label.length;
          const attrs = { class: "olv-syntax", "data-start": String(from) };
          span(from, a, attrs);
          span(a, to - 2, {
            class: "olv-wiki",
            "data-start": String(from),
            "data-source": link.raw,
          });
          span(to - 2, to, attrs);
        }
      });
      decorations = SetType.create(model, spans);
      last = model;
      return decorations;
    } catch (e) {
      Zotero.debug("[ObsidianLiveNote] decorations: " + e);
      return null;
    }
  }, w);
  const props = into({}, w);
  props.wrappedJSObject.decorations = compute;
  view.setProps(props.wrappedJSObject);
  const installed = view.props.decorations;
  return () => {
    if (!view.isDestroyed && view.props.decorations === installed)
      view.setProps(into({ decorations: undefined }, w).wrappedJSObject);
  };
}

export function bindReading(
  doc: Document,
  files: Catalog,
  enabled: Enabled,
  log: (s: string) => void,
) {
  const w: any = doc.defaultView;
  const view = w.wrappedJSObject._currentEditorInstance._editorCore.view;
  let clean = () => {};
  try {
    clean = decorate(view, w, enabled);
  } catch (e) {
    log("decorations: " + e);
  }
  const popup = doc.createElement("div");
  popup.className = "olv-card";
  popup.setAttribute("role", "group");
  let disposed = false,
    frame = 0;
  let active: HTMLElement | undefined;
  const source = doc.createElement("style");
  doc.head.append(source);
  let exposed: string | undefined;
  const allowed = (target: string) =>
    enabled(target.split("/").pop()!.startsWith("@") ? "papers" : "links");
  const title = (link: Wiki) => msg("Obsidian note · ") + link.target;
  const alias = (link: Wiki) =>
    link.label === link.target || link.label === link.target.split("/").pop()
      ? ""
      : msg("Shown as ") + link.label;
  function open(entry?: Reference) {
    if (disposed) return;
    if (!entry) {
      Zotero.alert(
        w.top,
        "Obsidian Live Note",
        msg("No unique note found in this vault."),
      );
      return;
    }
    const c = config(Zotero);
    const file = safePath(c.root, entry.path, files.symlink);
    Zotero.launchURL(obsidianURI(c, file));
  }
  function close() {
    w.cancelAnimationFrame(frame);
    frame = 0;
    active = undefined;
    popup.remove();
  }
  function position(card: HTMLElement, anchor: HTMLElement) {
    const box = anchor.getBoundingClientRect();
    const area = view.dom.closest(".editor-core").getBoundingClientRect();
    card.classList.toggle(
      "olv-outside",
      box.bottom <= area.top || box.top >= area.bottom,
    );
    const width = Math.min(
      area.width,
      doc.documentElement.clientWidth,
      w.innerWidth,
    );
    card.style.setProperty("--olv-width", width - 16 + "px");
    card.style.setProperty(
      "--olv-height",
      Math.max(48, area.height - 12) + "px",
    );
    const height = card.offsetHeight;
    const above = box.top - height - 8;
    const top = above >= area.top ? above : box.bottom + 8;
    const left = (box.left + box.right - card.offsetWidth) / 2;
    card.style.setProperty(
      "--olv-x",
      Math.max(5, Math.min(left, width - card.offsetWidth - 8)) + "px",
    );
    card.style.setProperty(
      "--olv-y",
      Math.max(area.top + 2, Math.min(top, area.bottom - height - 4)) + "px",
    );
  }
  // Do not mutate nodes inside ProseMirror's contenteditable subtree.
  function reveal(start?: string) {
    if (exposed === start) return;
    exposed = start;
    source.textContent =
      start && /^\d+$/.test(start)
        ? '.primary-editor .olv-syntax[data-start="' +
          start +
          '"] {font-size:inherit;letter-spacing:inherit}'
        : "";
  }
  function selectionChanged() {
    const s = doc.getSelection();
    const el = s?.anchorNode?.parentElement?.closest<HTMLElement>(
      ".olv-syntax,.olv-wiki",
    );
    if (active && el !== active && !popup.contains(doc.activeElement)) close();
    if (!el) return reveal();
    const raw = el.firstChild;
    if (
      el.classList.contains("olv-syntax") &&
      raw &&
      s?.anchorOffset !== 0 &&
      s?.anchorOffset !== raw.textContent?.length
    )
      reveal(el.dataset.start);
    else if (el.dataset.start !== exposed) reveal();
  }
  function openLiteral(el: HTMLElement) {
    const link = literals(el.dataset.source || "")[0];
    if (link)
      void files
        .references()
        .then((rows) => open(resolveNote(rows, link.target)))
        .catch((e) => log(String(e)));
  }
  function show(el: HTMLElement, keyboard = false) {
    if (
      !el.isConnected ||
      !el.dataset.source ||
      doc.querySelector(".olv-menu,.link-popup")
    )
      return;
    const link = literals(el.dataset.source)[0];
    if (!link) return;
    active = el;
    popup.replaceChildren();
    const from = Number(el.dataset.start),
      to = from + link.raw.length;
    const act = (edit: boolean) => {
      if (!el.isConnected || view.state.doc.textBetween(from, to) !== link.raw)
        return close();
      close();
      const { selection, tr } = view.state;
      if (edit) reveal(el.dataset.start);
      else tr.insertText(link.label, from, to);
      const a = edit ? from + 2 : from + link.label.length;
      tr.setSelection(
        selection.constructor.create(tr.doc, a, edit ? to - 2 : a),
      );
      view.dispatch(tr.scrollIntoView());
      view.focus();
    };
    function button(label: string, click: () => void) {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = click;
      popup.append(b);
      return b;
    }
    const name = button(title(link), () => openLiteral(el));
    name.title = msg("Open in Obsidian");
    if (alias(link)) {
      const sub = doc.createElement("small");
      sub.textContent = alias(link);
      name.append(sub);
    }
    if (view.editable) {
      button(msg("Edit"), () => act(true));
      button(msg("Unlink"), () => act(false));
    }
    doc.body.append(popup);
    position(popup, el);
    if (keyboard) name.focus();
  }
  function literalAtSelection() {
    const s = doc.getSelection();
    if (!s?.isCollapsed) return;
    return (
      s.anchorNode?.parentElement?.closest<HTMLElement>(".olv-wiki") ??
      undefined
    );
  }
  type NativePopup = {
    card: HTMLElement;
    anchor: HTMLAnchorElement | null;
    node: HTMLElement;
    href: string;
    label: string;
    timer?: number;
  };
  let current: NativePopup | undefined;
  function reset() {
    if (!current) return;
    const { card, anchor, timer } = current;
    current = undefined;
    w.clearTimeout(timer);
    card.classList.remove("olv-pending");
    if (!card.classList.contains("olv-native-link")) return;
    card.classList.remove("olv-native-link", "olv-outside");
    for (const attr of ["data-title", "data-alias", "aria-label", "title"])
      anchor?.removeAttribute(attr);
    for (const key of ["width", "height", "x", "y"])
      card.style.removeProperty("--olv-" + key);
  }
  function finish(item: NativePopup, rows: Reference[]) {
    const { card, anchor, node, href, label, timer } = item;
    item.timer = undefined;
    w.clearTimeout(timer);
    card.classList.remove("olv-pending");
    if (
      !anchor?.isConnected ||
      !node.isConnected ||
      view.state.link$?.popup?.node !== node ||
      anchor.getAttribute("href") !== href ||
      node.textContent !== label
    )
      return;
    const link = nativeLink(href, label, config(Zotero), rows);
    if (!link) return;
    card.classList.add("olv-native-link");
    anchor.dataset.title = title(link);
    anchor.dataset.alias = alias(link);
    anchor.title = msg("Open in Obsidian");
    anchor.setAttribute(
      "aria-label",
      [anchor.title, title(link), alias(link)].filter(Boolean).join(" · "),
    );
    position(card, node);
  }
  // Zotero may briefly mount the URL input before the link buttons. Give
  // that transition and a cold lookup one shared deadline. Never re-style
  // a native fallback after the deadline, even if the lookup succeeds.
  function resolvePopup(item: NativePopup) {
    const rows = item.anchor && files.displayReferences();
    if (Array.isArray(rows)) return finish(item, rows);
    const settle = (entries: Reference[]) => {
      if (current === item && item.timer !== undefined) finish(item, entries);
    };
    if (item.timer === undefined) {
      item.card.classList.add("olv-pending");
      item.timer = w.setTimeout(() => settle([]), 120);
    }
    void rows?.then(settle, (e) => {
      settle([]);
      log("link lookup: " + e);
    });
  }
  function update() {
    if (disposed) return;
    const card = doc.querySelector<HTMLElement>(".link-popup");
    if (!card) return reset();
    const state = view.state.link$?.popup;
    const node = state?.node as HTMLElement | undefined;
    const anchor = card.querySelector<HTMLAnchorElement>(".link a");
    const href = state?.href || "";
    if (!node || state.edit || (anchor && anchor.getAttribute("href") !== href))
      return reset();
    const label = node.textContent || "";
    if (
      current?.card === card &&
      current.node === node &&
      current.href === href &&
      current.label === label
    ) {
      if (current.anchor === anchor) return;
      if (!current.anchor) {
        current.anchor = anchor;
        if (current.timer !== undefined) resolvePopup(current);
        return;
      }
    }
    // Switching from the buttons to an input is a deliberate Edit.
    const editing = !anchor && current?.card === card;
    reset();
    close();
    const target = nativeTarget(href, label, config(Zotero));
    if (!target || !allowed(target)) return;
    current = { card, anchor, node, href, label };
    // React may only reposition the existing popup when selecting a
    // different label with the same href. Observe that card alone.
    observer.observe(card, {
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    if (!editing) resolvePopup(current);
  }
  // Mutation observers run before paint. Waiting for another animation
  // frame here allows Gecko to draw the unstyled native link first.
  const observer = new w.MutationObserver(update);
  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href"],
  });
  const click = (e: MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>(".olv-wiki");
    if (el && !e.shiftKey && doc.getSelection()?.isCollapsed) {
      if (e.ctrlKey || e.metaKey) {
        openLiteral(el);
      } else {
        close();
        frame = w.requestAnimationFrame(() => {
          frame = 0;
          if (!disposed && literalAtSelection() === el) show(el);
        });
      }
    } else if (!popup.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (
      e.key === "Escape" &&
      current &&
      (current.card.classList.contains("olv-pending") ||
        current.card.classList.contains("olv-native-link"))
    ) {
      view.state.link$?.popup?.cancel?.();
      view.focus();
    } else if (e.key === "Escape" && (frame || popup.isConnected)) {
      close();
      view.focus();
    } else if (
      e.key === "Tab" &&
      e.shiftKey &&
      !popup.contains(e.target as Node) &&
      literalAtSelection()
    ) {
      show(literalAtSelection()!, true);
    } else if (
      e.key === "Enter" &&
      (e.ctrlKey || e.metaKey) &&
      literalAtSelection()
    ) {
      openLiteral(literalAtSelection()!);
    } else {
      if (!popup.contains(e.target as Node)) close();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // Both the native popup and Ctrl/Cmd-click post openURL to the editor
  // iframe. Stop local targets here, before Zotero's generic URL handler.
  const route = (e: MessageEvent) => {
    const data = e.data;
    if (
      e.source !== w ||
      data?.instanceID !==
        w.wrappedJSObject._currentEditorInstance?.instanceID ||
      data.message?.action !== "openURL"
    )
      return;
    const href = data.message.url;
    if (typeof href !== "string" || !localLink(href)) return;
    e.stopImmediatePropagation();
    void files
      .references()
      .then((rows) =>
        open(nativeLink(href, "link", config(Zotero), rows)?.entry),
      )
      .catch((err) => log(String(err)));
  };
  const scroll = () => {
    if (active) position(popup, active);
    if (current?.card.classList.contains("olv-native-link"))
      position(current.card, current.node);
  };
  const input = () => {
    close();
    const el = literalAtSelection();
    if (el) reveal(el.dataset.start);
  };
  doc.addEventListener("selectionchange", selectionChanged);
  doc.addEventListener("click", click, true);
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("beforeinput", input, true);
  doc.addEventListener("scroll", scroll, true);
  w.addEventListener("resize", scroll);
  w.addEventListener("message", route, true);
  // With export enabled the read-only parent check already collects names.
  if (!enabled("export")) {
    const c = config(Zotero);
    for (const anchor of doc.querySelectorAll(".primary-editor a[href]")) {
      const target = nativeTarget(
        anchor.getAttribute("href")!,
        anchor.textContent || "",
        c,
      );
      if (!target || !allowed(target)) continue;
      void Promise.resolve(files.displayReferences()).catch((e) =>
        log("link lookup: " + e),
      );
      break;
    }
  }
  update();
  return () => {
    disposed = true;
    observer.disconnect();
    reset();
    close();
    source.remove();
    doc.removeEventListener("selectionchange", selectionChanged);
    doc.removeEventListener("click", click, true);
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("beforeinput", input, true);
    doc.removeEventListener("scroll", scroll, true);
    w.removeEventListener("resize", scroll);
    w.removeEventListener("message", route, true);
    clean();
  };
}
