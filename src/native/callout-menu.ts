import {
  removalOptions,
  change,
  enclosing,
  header,
  insertCallout,
  remove,
  target,
  type Header,
} from "./callout";
import { canonicalType, paintIcon, typeName, types } from "./presentation";
import { msg } from "./locale";

export function bindCalloutMenu(
  doc: Document,
  view: any,
  log: (s: string) => void,
) {
  const w = doc.defaultView!;
  const panel = doc.createElement("section");
  panel.className = "olv-picker olv-menu";
  panel.setAttribute("role", "menu");
  panel.setAttribute("aria-label", msg("Callout"));
  let anchor: HTMLElement | undefined, model: any, selection: any;
  function close(restore = false) {
    if (!anchor) return;
    if (anchor.classList.contains("olv-type"))
      anchor.removeAttribute("aria-expanded");
    anchor = undefined;
    panel.remove();
    if (restore && !view.isDestroyed) view.focus();
  }
  function position(e?: Event) {
    if (!anchor || e?.target === panel) return;
    if (
      !anchor.isConnected ||
      view.state.doc !== model ||
      !selection.eq(view.state.selection)
    )
      return close();
    const r = anchor.getBoundingClientRect();
    const area = view.dom.closest(".editor-core").getBoundingClientRect();
    const top = Math.max(4, area.top),
      bottom = Math.min(w.innerHeight, area.bottom) - 4;
    if (
      anchor.classList.contains("olv-type") &&
      (r.bottom < top || r.top > bottom)
    )
      return close(true);
    panel.style.maxHeight = bottom - top + "px";
    const below = r.bottom + 4,
      above = r.top - panel.offsetHeight - 4;
    panel.style.left =
      Math.max(5, Math.min(w.innerWidth - panel.offsetWidth - 5, r.left - 4)) +
      "px";
    panel.style.top =
      Math.max(
        top,
        Math.min(
          bottom - panel.offsetHeight,
          below + panel.offsetHeight <= bottom ? below : above,
        ),
      ) + "px";
  }
  panel.onkeydown = (e) => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const buttons = Array.from(panel.querySelectorAll("button"));
    const index = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    // Preserve the column between type rows. The three folding choices
    // occupy full rows, so a fixed stride would skip a choice.
    const adjacent = (direction: number) => {
      const current = buttons[index];
      if (!current) return 0;
      const order = direction === 1 ? buttons : [...buttons].reverse();
      const next =
        order.find((b) => direction * (b.offsetTop - current.offsetTop) > 0) ??
        order[0];
      const sameColumn = buttons.find(
        (b) =>
          b.offsetTop === next.offsetTop && b.offsetLeft === current.offsetLeft,
      );
      return buttons.indexOf(sameColumn ?? next) - index;
    };
    const delta: Record<string, number> = {
      ArrowDown: adjacent(1),
      ArrowUp: adjacent(-1),
      ArrowRight: 1,
      ArrowLeft: -1,
      Home: -index,
      End: buttons.length - index - 1,
    };
    if (e.key === "Escape" || e.key === "Tab") close(true);
    else if (Object.hasOwn(delta, e.key))
      buttons[(index + delta[e.key] + buttons.length) % buttons.length].focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  function show(el: HTMLElement, h?: Header) {
    close();
    model = view.state.doc;
    selection = view.state.selection;
    anchor = el;
    if (el.classList.contains("olv-type"))
      el.setAttribute("aria-expanded", "true");
    panel.replaceChildren();
    const row = (
      name: string,
      act: () => void,
      checked?: boolean,
      id?: string,
    ) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute(
        "role",
        checked === undefined ? "menuitem" : "menuitemradio",
      );
      if (checked !== undefined)
        b.setAttribute("aria-checked", String(checked));
      if (id) {
        b.dataset.type = id;
        const icon = doc.createElement("i");
        paintIcon(icon, id);
        b.append(icon);
      }
      b.append(name);
      b.onclick = () => {
        const valid =
          !view.isDestroyed &&
          view.editable &&
          !view.composing &&
          view.state.doc === model &&
          selection.eq(view.state.selection);
        close();
        if (!valid) return;
        try {
          act();
        } catch (e) {
          log("callout: " + e);
        }
        view.focus();
      };
      panel.append(b);
      return b;
    };
    const current = h && canonicalType(h.id);
    for (const id of current && !types.includes(current)
      ? [h!.id, ...types]
      : types) {
      row(
        typeName(id),
        () => (h ? change(view, h, id) : insertCallout(view, id)),
        h && current === canonicalType(id),
        id,
      );
    }
    if (h) {
      panel.append(doc.createElement("hr"));
      for (const [sign, label] of [
        ["", "No folding"],
        ["+", "Open by default"],
        ["-", "Collapsed by default"],
      ]) {
        row(
          msg(label),
          () => change(view, h, h.id, sign),
          h.fold === sign,
        ).dataset.fold = sign;
      }
      panel.append(doc.createElement("hr"));
      const plain = row(msg("Plain quote"), () => remove(view, h, true));
      plain.dataset.convert = "quote";
      const unwrap = row(msg("Unwrap"), () => remove(view, h, false));
      unwrap.dataset.convert = "paragraph";
      const options = removalOptions(h, model.resolve(h.pos));
      if (!options.quote) {
        const hint = doc.createElement("small");
        hint.className = "olv-quote-reason";
        hint.textContent = msg(
          options.unwrap
            ? "A quote would turn your text into a callout. Use Unwrap to keep it literal."
            : "This would turn the outer quote into a callout. Start the title with ordinary text, then try again.",
        );
        for (const b of options.unwrap ? [plain] : [plain, unwrap]) {
          b.setAttribute("aria-disabled", "true");
          b.onclick = null;
          b.title = hint.textContent;
          b.setAttribute("aria-description", hint.textContent);
        }
        panel.insertBefore(hint, options.unwrap ? unwrap : null);
      }
    }
    doc.body.append(panel);
    position();
    const initial =
      panel.querySelector<HTMLButtonElement>(
        '[data-type][aria-checked="true"]',
      ) || panel.querySelector("button");
    if (initial && panel.isConnected) {
      initial.focus({ preventScroll: true });
      if (initial.offsetTop + initial.offsetHeight > panel.clientHeight)
        panel.scrollTop = initial.offsetTop;
    }
  }
  const down = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest(".olv-type,.olv-fold")) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
    }
    if (!panel.contains(t)) close();
  };
  const click = (e: MouseEvent) => {
    const icon = (e.target as HTMLElement).closest<HTMLElement>(".olv-type");
    if (!icon || !view.editable || view.composing) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = view.posAtDOM(icon, 0) - 2;
    const h = header(view.state.doc.nodeAt(pos), pos);
    if (h) show(icon, h);
  };
  // Add a selection-safe entry only to the native Format Text dropdown.
  // The dropdown is mounted anew each time. Keep the toolbar itself intact.
  const format = () => {
    const options = doc.querySelector(".text-dropdown .block-options");
    if (
      !options ||
      !view.editable ||
      view.composing ||
      options.querySelector(".olv-format")
    )
      return;
    const { selection, doc: model } = view.state;
    const h = enclosing(selection.$from);
    if (h ? selection.to >= h.pos + h.node.nodeSize : !target(selection))
      return;
    const toggle = doc.querySelector<HTMLElement>(".text-dropdown > button");
    if (!toggle) return;
    const b = doc.createElement("button");
    b.className = "option olv-format";
    b.type = "button";
    b.setAttribute("role", "menuitem");
    const icon = doc.createElement("i");
    paintIcon(icon, h?.id ?? "note");
    b.append(icon, msg("Callout"));
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (view.state.doc !== model || !selection.eq(view.state.selection))
        return;
      toggle.click();
      show(toggle, h);
    };
    options.insertBefore(b, options.lastElementChild);
  };
  const observer = new (w as any).MutationObserver(format);
  observer.observe(doc.querySelector(".toolbar") || doc.body, {
    childList: true,
    subtree: true,
  });
  format();
  const dismiss = () => close();
  const focus = (e: FocusEvent) => {
    if (!panel.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.isComposing &&
      (e.key === "Enter" || e.key === " ") &&
      (e.target as HTMLElement).matches?.(".olv-type,.olv-fold")
    )
      e.stopImmediatePropagation();
  };
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("mousedown", down, true);
  doc.addEventListener("click", click, true);
  doc.addEventListener("focusin", focus);
  doc.addEventListener("scroll", position, true);
  w.addEventListener("resize", position);
  w.addEventListener("blur", dismiss);
  return () => {
    observer.disconnect();
    doc.querySelector(".olv-format")?.remove();
    close(panel.contains(doc.activeElement));
    doc.removeEventListener("mousedown", down, true);
    doc.removeEventListener("click", click, true);
    doc.removeEventListener("focusin", focus);
    doc.removeEventListener("scroll", position, true);
    w.removeEventListener("resize", position);
    w.removeEventListener("blur", dismiss);
    doc.removeEventListener("keydown", key, true);
  };
}
