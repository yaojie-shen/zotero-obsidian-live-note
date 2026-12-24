import { bindCalloutMenu } from "./callout-menu";
import { presentation } from "./presentation";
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
function decorate(view: any, w: any, enabled: Enabled, vaultLinks: boolean) {
  const Decoration = view.docView?.outerDeco?.[0]?.constructor;
  const SetType = view.state.search$?.decorations?.constructor;
  if (!Decoration?.inline || !SetType?.create || view.props.decorations)
    return () => {};
  const present = presentation(enabled, w, Decoration, view);
  let folded: (() => boolean)[] = [];
  let last: any, decorations: any;
  const compute = expose(() => {
    try {
      const model = view.state.doc;
      // Native search and cursor movement can enter hidden content
      // without changing the document.
      if (last === model && !folded.some((hidden) => hidden()))
        return decorations;
      const next: (() => boolean)[] = [];
      const spans = new w.wrappedJSObject.Array();
      function span(a: number, b: number, attrs: object) {
        spans.push(Decoration.inline(a, b, into(attrs, w)));
      }
      model.descendants((node: any, pos: number, parent: any) => {
        node = node.wrappedJSObject || node;
        if (node.type.name === "listItem" || node.type.name === "blockquote") {
          const hidden = present(
            node,
            pos,
            parent.wrappedJSObject || parent,
            spans,
            span,
            last,
          );
          if (hidden) next.push(hidden);
        }
        if (!vaultLinks) return;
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
          // The opening edge can hold Gecko's caret and IME preedit.
          // Keep an alias's hidden target and pipe out of that text run.
          span(from, from + 2, { ...attrs, class: "olv-syntax olv-open" });
          if (a > from + 2) span(from + 2, a, attrs);
          span(a, to - 2, {
            class: "olv-wiki",
            "data-start": String(from),
            "data-source": link.raw,
          });
          span(to - 2, to, attrs);
        }
      });
      decorations = SetType.create(model, spans);
      folded = next;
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
  function editMarker(e: MouseEvent) {
    if (e.button !== 0 || !view.editable) return;
    // Gecko can route a click in the gutter to the list item itself.
    const mark = (e.target as Element)
      .closest(".olv-task")
      ?.querySelector(":scope > p:first-child > .olv-task-icon");
    if (!mark) return;
    const rect = mark.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      return;
    const at = view.posAtDOM(mark, 0) + 1;
    const { selection, tr } = view.state;
    const range = Object.getPrototypeOf(selection.constructor).fromJSON(
      tr.doc,
      into({ type: "text", anchor: at, head: at + 1 }, w),
    );
    e.preventDefault();
    e.stopPropagation();
    view.dispatch(tr.setSelection(range));
    view.focus();
  }
  // Gecko can temporarily place the IME preedit in the closing delimiter
  // itself. Reveal just that run without touching the editable subtree.
  const composition = w.document.createElement("style");
  function revealComposition() {
    const offset = w.document
      .getSelection()
      ?.anchorNode?.parentElement?.getAttribute("data-olv-offset");
    if (!offset || !/^\d+$/.test(offset)) return;
    composition.textContent =
      '.primary-editor .olv-math-syntax[data-olv-offset="' +
      offset +
      '"] {display:inline;color:inherit}';
    w.document.head.append(composition);
  }
  const restoreComposition = () => composition.remove();
  view.dom.addEventListener("compositionstart", revealComposition, true);
  view.dom.addEventListener("compositionend", restoreComposition, true);
  view.dom.addEventListener("blur", restoreComposition, true);
  view.dom.addEventListener("mousedown", editMarker, true);
  return () => {
    view.dom.removeEventListener("compositionstart", revealComposition, true);
    view.dom.removeEventListener("compositionend", restoreComposition, true);
    view.dom.removeEventListener("blur", restoreComposition, true);
    restoreComposition();
    view.dom.removeEventListener("mousedown", editMarker, true);
    if (!view.isDestroyed && view.props.decorations === installed) {
      const focused = w.document.activeElement?.matches(".olv-fold,.olv-type");
      view.setProps(into({ decorations: undefined }, w).wrappedJSObject);
      if (focused) view.focus();
    }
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
  const vaultLinks = files.configured();
  try {
    clean = decorate(view, w, enabled, vaultLinks);
    if (enabled("callouts") && view.editable) {
      const clear = clean;
      const menu = bindCalloutMenu(doc, view, log);
      clean = () => {
        menu();
        clear();
      };
    }
  } catch (e) {
    log("decorations: " + e);
  }
  if (!vaultLinks || (!enabled("links") && !enabled("papers"))) return clean;
  const popup = doc.createElement("div");
  popup.className = "olv-card";
  popup.setAttribute("role", "group");
  let disposed = false,
    frame = 0;
  let active: HTMLElement | undefined;
  let pending:
    | {
        el: HTMLElement;
        raw: string;
        start: number;
        offset: number;
        model: object;
        retiring: Element | null;
      }
    | undefined;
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
  let press:
    | { el: HTMLElement; x: number; y: number; current: () => boolean }
    | undefined;
  function cancelClick() {
    press = undefined;
    pending = undefined;
    if (frame) w.cancelAnimationFrame(frame);
    frame = 0;
  }
  function close() {
    cancelClick();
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
          '"] {display:inline;color:inherit;pointer-events:auto;white-space:inherit;font-size:inherit;font-family:inherit;letter-spacing:inherit}'
        : "";
  }
  function selectionChanged() {
    const s = doc.getSelection();
    const el = s?.anchorNode?.parentElement?.closest<HTMLElement>(
      ".olv-syntax,.olv-wiki",
    );
    if (pending && !sameCaret()) cancelClick();
    if (active && el !== active && !popup.contains(doc.activeElement)) close();
    if (!s || !el) return reveal();
    const raw = el.firstChild;
    if (el.classList.contains("olv-syntax") && raw) {
      const opening = el.classList.contains("olv-open");
      const offset = s.anchorOffset;
      // Gecko can prepend preedit to the opening brackets. The caret
      // remains outside the link while both brackets are to its right.
      if (opening && raw.textContent?.slice(offset).endsWith("[["))
        return reveal();
      // The joint between [[ and target| is still inside the source.
      // Gecko can put the selection on either side of that DOM boundary.
      const atTarget = opening
        ? el.nextElementSibling?.classList.contains("olv-syntax")
        : offset === 0 &&
          el.previousElementSibling?.classList.contains("olv-open");
      if (atTarget || (offset !== 0 && offset !== raw.textContent?.length))
        return reveal(el.dataset.start);
    }
    // A completion can move directly from the exposed target to the
    // outside of the same link without ever leaving its decorations.
    if (
      el.dataset.start !== exposed ||
      (raw?.textContent === "]]" && s.anchorOffset === 2)
    )
      reveal();
  }
  function openLiteral(el: HTMLElement, current?: () => boolean) {
    const link = literals(el.dataset.source || "")[0];
    if (link)
      void files
        .references()
        .then((rows) => {
          const note = resolveNote(rows, link.target);
          if (!current || (note && current())) open(note);
        })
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
  function sameCaret() {
    return (
      pending &&
      literalAtSelection() === pending.el &&
      doc.getSelection()?.anchorOffset === pending.offset
    );
  }
  // The first frame can precede Zotero's selection notification. In that
  // order keep just this click until the old native popup is removed.
  function reconcileClick() {
    if (!pending || disposed) return;
    const { el, raw, start, retiring } = pending;
    const card = doc.querySelector(".link-popup");
    if (
      !sameCaret() ||
      !el.isConnected ||
      !view.dom.contains(el) ||
      view.isDestroyed ||
      view.state.doc !== pending.model ||
      w.wrappedJSObject._currentEditorInstance?._editorCore?.view !== view ||
      el.dataset.source !== raw ||
      Number(el.dataset.start) !== start ||
      doc.querySelector(".olv-menu") ||
      (card && card !== retiring)
    )
      return cancelClick();
    if (frame || card) return;
    pending = undefined;
    const link = literals(raw)[0];
    const { doc: model, selection } = view.state;
    const end = start + raw.length;
    if (
      !link ||
      el.textContent !== link.label ||
      !allowed(link.target) ||
      selection.from !== selection.to ||
      selection.from < end - 2 - link.label.length ||
      selection.to > end - 2 ||
      model.textBetween(start, end) !== raw
    )
      return;
    show(el);
  }
  // A selection owns one lookup and one deadline. React may replace the
  // popup's DOM nodes while that selection and its outcome stay the same.
  type NativePopup = {
    card: HTMLElement;
    anchor: HTMLAnchorElement | null;
    node: HTMLElement;
    href: string;
    label: string;
    outcome: "initial" | "loading" | "native" | Wiki;
    timer?: number;
  };
  let current: NativePopup | undefined;
  // Zotero positions a reused popup in its layout effect, while the old
  // card still controls its size. Measure again in native coordinates when
  // returning the controls to Zotero, before the next paint.
  function positionNative(card: HTMLElement, node?: HTMLElement) {
    const container = card.parentElement;
    if (
      !node?.isConnected ||
      !card.isConnected ||
      !container?.classList.contains("popup-container")
    )
      return;
    const scroller = view.dom.closest(".editor-core");
    const area = scroller.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const height = card.offsetHeight,
      width = card.offsetWidth;
    const left = (box.left + box.right - width) / 2 + 1;
    card.style.left =
      Math.round(Math.max(2, Math.min(left, container.offsetWidth - width))) +
      "px";
    // Native top is in scroll-content coordinates. A lookup may finish
    // after the label has scrolled away. Clamping it to today's viewport
    // would strand Edit and Unlink there when the user scrolls back.
    if (box.bottom <= area.top || box.top >= area.bottom) return;
    const above = box.top - area.top - height - 10;
    const top = above >= 0 ? above : box.bottom - area.top + 10;
    card.classList.toggle("popup-top", above >= 0);
    card.classList.toggle("popup-bottom", above < 0);
    card.style.top =
      Math.round(
        scroller.scrollTop + Math.max(0, Math.min(top, area.height - height)),
      ) + "px";
  }
  function clearPresentation({ card, anchor }: NativePopup) {
    card.classList.remove("olv-pending");
    if (!card.classList.contains("olv-native-link")) return;
    card.classList.remove("olv-native-link", "olv-outside");
    for (const attr of ["data-title", "data-alias", "aria-label", "title"])
      anchor?.removeAttribute(attr);
    for (const key of ["width", "height", "x", "y"])
      card.style.removeProperty("--olv-" + key);
    positionNative(card, view.state.link$?.popup?.node);
  }
  function reset() {
    if (!current) return;
    w.clearTimeout(current.timer);
    clearPresentation(current);
    current = undefined;
  }
  function present(item: NativePopup) {
    const { card, anchor, node, outcome } = item;
    if (outcome === "initial" || outcome === "loading") {
      card.classList.add("olv-pending");
      if (item.timer === undefined)
        item.timer = w.setTimeout(() => finish(item, []), 120);
      return;
    }
    w.clearTimeout(item.timer);
    card.classList.remove("olv-pending");
    if (outcome === "native" || !anchor) return;
    card.classList.add("olv-native-link");
    anchor.dataset.title = title(outcome);
    anchor.dataset.alias = alias(outcome);
    anchor.title = msg("Open in Obsidian");
    anchor.setAttribute(
      "aria-label",
      [anchor.title, title(outcome), alias(outcome)]
        .filter(Boolean)
        .join(" · "),
    );
    position(card, node);
  }
  function finish(item: NativePopup, rows: Reference[]) {
    if (
      current !== item ||
      (item.outcome !== "loading" && item.outcome !== "initial")
    )
      return;
    const { node, href, label } = item;
    const state = view.state.link$?.popup;
    if (
      !node.isConnected ||
      state?.node !== node ||
      state.href !== href ||
      node.textContent !== label
    )
      return reset();
    item.outcome = nativeLink(href, label, config(Zotero), rows) ?? "native";
    // A transient input can also be narrower than the fallback buttons.
    if (item.outcome === "native" && item.anchor)
      positionNative(item.card, node);
    present(item);
  }
  function update(inherited = false) {
    if (disposed) return;
    const card = doc.querySelector<HTMLElement>(".link-popup");
    if (!card) {
      reset();
      reconcileClick();
      return;
    }
    if (pending) reconcileClick();
    const state = view.state.link$?.popup;
    const node = state?.node as HTMLElement | undefined;
    const anchor = card.querySelector<HTMLAnchorElement>(".link a");
    const href = state?.href || "";
    if (!node || state.edit || (anchor && anchor.getAttribute("href") !== href))
      return reset();
    const label = node.textContent || "";
    if (
      current &&
      current.node === node &&
      current.href === href &&
      current.label === label
    ) {
      if (current.card === card && current.anchor === anchor) return;
      // Only a transition from buttons to an input on the same selection
      // is Edit. A newly selected link may initially render as an input.
      if (current.anchor && !anchor && card.querySelector(".link input"))
        current.outcome = "native";
      clearPresentation(current);
      current.card = card;
      current.anchor = anchor;
    } else {
      reset();
      if (!pending) close();
      const target = nativeTarget(href, label, config(Zotero));
      if (!target || !allowed(target)) return;
      // A popup that predates binding may already have painted. Preserve
      // Zotero's presentation for the remainder of that selection.
      current = {
        card,
        anchor,
        node,
        href,
        label,
        outcome: inherited ? "native" : "initial",
      };
    }
    observer.observe(card, {
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    const item = current;
    if (item.outcome === "initial" && anchor) {
      item.outcome = "loading";
      const rows = files.displayReferences();
      if (Array.isArray(rows)) return finish(item, rows);
      void rows.then(
        (entries) => finish(item, entries),
        (e) => {
          finish(item, []);
          log("link lookup: " + e);
        },
      );
    }
    present(item);
  }
  // Mutation observers run before paint. Waiting for another animation
  // frame here allows Gecko to draw the unstyled native link first.
  const observer = new w.MutationObserver(() => update());
  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href"],
  });
  function modifiedLiteral(e: MouseEvent) {
    const range = doc.getSelection();
    if (
      !(e.metaKey || e.ctrlKey) ||
      e.button !== 0 ||
      e.shiftKey ||
      e.altKey ||
      view.composing ||
      view.isDestroyed ||
      w.wrappedJSObject._currentEditorInstance?._editorCore?.view !== view ||
      range?.rangeCount !== 1 ||
      !view.dom.contains(range.anchorNode) ||
      !view.dom.contains(range.focusNode) ||
      range.isCollapsed !== view.state.selection.empty ||
      view.state.selection.toJSON().type !== "text"
    )
      return;
    const el = (e.target as Element).closest<HTMLElement>(".olv-wiki");
    if (!el || !view.dom.contains(el)) return;
    const raw = el.dataset.source,
      start = Number(el.dataset.start),
      link = raw && literals(raw)[0];
    if (
      !link ||
      link.raw !== raw ||
      link.label !== el.textContent ||
      !allowed(link.target) ||
      !Number.isInteger(start) ||
      start < 0 ||
      start + raw.length > view.state.doc.content.size ||
      view.state.doc.textBetween(start, start + raw.length) !== raw
    )
      return;
    return el;
  }
  // ProseMirror treats a modifier press as a request to select the
  // paragraph. Reserve the press, but open only on a real click.
  const down = (e: MouseEvent) => {
    press = undefined;
    const el = modifiedLiteral(e);
    if (!el) return;
    const { doc: model, selection } = view.state;
    press = {
      el,
      x: e.clientX,
      y: e.clientY,
      current: () =>
        !disposed &&
        !view.isDestroyed &&
        !view.composing &&
        view.state.doc === model &&
        view.state.selection === selection &&
        view.dom.contains(el),
    };
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // A drag can end back on the same label and still deliver a click.
  const track = (e: MouseEvent) => {
    if (
      press &&
      (!press.el.contains(e.target as Node) ||
        Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4)
    )
      press = undefined;
  };
  const click = (e: MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>(".olv-wiki");
    const start = press;
    cancelClick();
    if (start || (el && (e.ctrlKey || e.metaKey))) {
      if (start && start.el === modifiedLiteral(e) && start.current())
        openLiteral(start.el, start.current);
    } else if (el && !e.shiftKey && doc.getSelection()?.isCollapsed) {
      if (!e.altKey && !e.button && el.dataset.source) {
        close();
        pending = {
          el,
          raw: el.dataset.source,
          start: Number(el.dataset.start),
          offset: doc.getSelection()!.anchorOffset,
          model: view.state.doc,
          retiring: doc.querySelector(".link-popup"),
        };
        frame = w.requestAnimationFrame(() => {
          frame = 0;
          reconcileClick();
        });
      }
    } else if (!popup.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    const waiting = !!pending;
    if (e.key === "Escape") cancelClick();
    if (e.isComposing) return;
    if (
      e.key === "Escape" &&
      current &&
      (current.card.classList.contains("olv-pending") ||
        current.card.classList.contains("olv-native-link"))
    ) {
      const state = view.state.link$?.popup;
      if (typeof state?.cancel !== "function") return;
      // Some hosts defer both the state update and DOM removal.
      w.clearTimeout(current.timer);
      current.outcome = "native";
      state.cancel();
      view.focus();
    } else if (e.key === "Escape" && (waiting || popup.isConnected)) {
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
  doc.addEventListener("mousedown", down, true);
  doc.addEventListener("mousemove", track, true);
  doc.addEventListener("mouseup", track, true);
  doc.addEventListener("dragstart", cancelClick, true);
  doc.addEventListener("compositionstart", cancelClick, true);
  doc.addEventListener("click", click, true);
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("beforeinput", input, true);
  doc.addEventListener("input", cancelClick, true);
  doc.addEventListener("blur", cancelClick, true);
  w.addEventListener("blur", cancelClick);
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
  update(true);
  return () => {
    disposed = true;
    observer.disconnect();
    reset();
    close();
    source.remove();
    doc.removeEventListener("selectionchange", selectionChanged);
    doc.removeEventListener("mousedown", down, true);
    doc.removeEventListener("mousemove", track, true);
    doc.removeEventListener("mouseup", track, true);
    doc.removeEventListener("dragstart", cancelClick, true);
    doc.removeEventListener("compositionstart", cancelClick, true);
    doc.removeEventListener("click", click, true);
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("beforeinput", input, true);
    doc.removeEventListener("input", cancelClick, true);
    doc.removeEventListener("blur", cancelClick, true);
    w.removeEventListener("blur", cancelClick);
    doc.removeEventListener("scroll", scroll, true);
    w.removeEventListener("resize", scroll);
    w.removeEventListener("message", route, true);
    clean();
  };
}
