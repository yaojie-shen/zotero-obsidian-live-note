import type { NoteTarget } from "./export";
import { msg } from "./locale";

const symbols = {
  pending: "M6.5 11h.1m3.4 0h.1m3.4 0h.1",
  verified: "M6.5 11l2.3 2.3 4.7-5",
  exported: "M10 14V7.5m-3 3 3-3 3 3",
  unconfigured: "M8 9a2 2 0 1 1 3 1.7Q10 11 10 12m0 2h.1",
  paused: "M10 7v4m0 3h.1",
  failed: "M7.5 8l5 5m0-5-5 5",
};
export type Status = {
  kind: keyof typeof symbols;
  text: string;
  filename?: string;
  target?: NoteTarget;
  preview?: string;
  missing?: boolean;
  exportable?: boolean;
};

export function bindStatus(
  doc: Document,
  read: () => Status | undefined,
  recheck: () => void,
  copy: (text: string) => void,
  openNote?: (target: NoteTarget, visible: () => boolean) => Promise<void>,
  createNote?: () => void,
  exportNow?: () => void,
) {
  const w = doc.defaultView!;
  const button = doc.createElement("button");
  button.className = "toolbar-button olv-status";
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", "false");
  const svg = "http://www.w3.org/2000/svg";
  const icon = doc.createElementNS(svg, "svg"),
    path = doc.createElementNS(svg, "path");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  icon.append(path);
  button.append(icon);
  const panel = doc.createElement("div");
  panel.className = "olv-status-panel";
  panel.tabIndex = -1;
  const fallback: Status = {
    kind: "unconfigured",
    text: msg("Choose a vault in Settings."),
  };
  let value = fallback;
  let open = false,
    timer = 0;
  let previous: HTMLElement | null = null;
  let attempt = 0,
    opening = false,
    openFailed = false;
  function resetAction() {
    attempt++;
    opening = false;
    openFailed = false;
  }
  const mac = /Mac/.test(w.navigator.platform);
  const shortcut = mac
    ? msg("⌘-click to open in Obsidian")
    : msg("Ctrl-click to open in Obsidian");

  function position() {
    const box = button.getBoundingClientRect();
    const top = box.bottom + 5;
    panel.style.top = top + "px";
    panel.style.maxHeight = Math.max(0, w.innerHeight - top - 6) + "px";
    panel.style.left =
      Math.max(6, Math.min(box.right, w.innerWidth - 6) - panel.offsetWidth) +
      "px";
  }
  function hide(restore = false) {
    w.clearTimeout(timer);
    timer = 0;
    open = false;
    resetAction();
    button.setAttribute("aria-expanded", "false");
    panel.remove();
    const target = previous;
    previous = null;
    if (restore && target?.isConnected && doc.hasFocus()) {
      if (target === button) restoreButton();
      else target.focus({ preventScroll: true });
      // Returning from details should not reopen the focus tooltip.
      w.clearTimeout(timer);
    }
  }
  function action(label: string, run: () => void) {
    const el = doc.createElement("button");
    el.type = "button";
    el.textContent = msg(label);
    el.onclick = run;
    panel.append(el);
  }
  function extraFilename() {
    return value.filename && !value.text.endsWith(value.filename)
      ? value.filename
      : "";
  }
  function canOpen() {
    return (
      openNote && value.target && value.filename && value.kind !== "pending"
    );
  }
  async function launch() {
    const snapshot = value;
    if (
      !openNote ||
      !snapshot.target ||
      !open ||
      opening ||
      read() !== snapshot
    )
      return;
    const id = ++attempt;
    const current = () =>
      open &&
      id === attempt &&
      button.isConnected &&
      panel.isConnected &&
      read() === snapshot;
    opening = true;
    openFailed = false;
    render();
    try {
      await openNote(snapshot.target, current);
      if (current()) hide(true);
    } catch {
      if (!current()) return;
      opening = false;
      openFailed = true;
      render();
    }
  }
  function noteButton() {
    const el = doc.createElement("button");
    el.type = "button";
    el.className = "olv-open-note";
    el.disabled = opening;
    const file = doc.createElement("span");
    file.textContent = value.filename!;
    const label = doc.createElement("span");
    label.textContent = msg(opening ? "Opening…" : "Open in Obsidian");
    const arrow = doc.createElementNS(svg, "svg");
    arrow.setAttribute("viewBox", "0 0 16 16");
    arrow.setAttribute("aria-hidden", "true");
    const line = doc.createElementNS(svg, "path");
    line.setAttribute("d", "M4 12 12 4M5 4h7v7");
    arrow.append(line);
    label.append(arrow);
    el.append(file, label);
    el.setAttribute("aria-label", label.textContent + " · " + file.textContent);
    el.onclick = () => {
      if (el.isConnected) void launch();
    };
    panel.append(el);
  }
  function render() {
    const focused = panel.contains(doc.activeElement);
    panel.replaceChildren();
    panel.setAttribute("role", open ? "dialog" : "tooltip");
    panel.setAttribute("aria-live", open ? "polite" : "off");
    panel.setAttribute("aria-label", button.getAttribute("aria-label")!);
    const title = doc.createElement("strong");
    title.textContent =
      "Obsidian · " + (open ? msg("One-way export") : value.text);
    panel.append(title);
    const showNote = open && canOpen();
    if (showNote && (value.kind === "verified" || value.kind === "exported")) {
      const badge = doc.createElement("span");
      badge.className = "olv-status-result";
      badge.textContent = msg(
        value.kind === "verified" ? "Verified" : "Exported",
      );
      if (!openFailed) title.append(badge);
    } else if (open) {
      const state = doc.createElement("div");
      state.textContent = value.text;
      panel.append(state);
    }
    if (showNote) noteButton();
    else if (extraFilename()) {
      const file = doc.createElement("div");
      file.textContent = extraFilename();
      panel.append(file);
    }
    if (!open && canOpen()) {
      const hint = doc.createElement("div");
      hint.textContent = shortcut;
      panel.append(hint);
    }
    if (open && openFailed) {
      const failure = doc.createElement("div");
      failure.textContent = msg(
        "Could not open the note. Recheck the match and try again.",
      );
      panel.append(failure);
    }
    if (open && (value.kind === "paused" || value.kind === "failed")) {
      const preview = value.preview;
      if (preview) {
        const hint = doc.createElement("div");
        hint.textContent = msg(
          "Back up edits, then compare the text between the two persist blocks.",
        );
        panel.append(hint);
        action("Copy proposed text", () => copy(preview));
      }
    }
    if (open && value.kind === "paused" && value.missing && createNote)
      action("Create Obsidian Note…", () => {
        const snapshot = value;
        if (!open || read() !== snapshot) return;
        hide(true);
        createNote();
      });
    if (open && value.kind === "paused" && value.exportable && exportNow)
      action("Export now", () => {
        const snapshot = value;
        if (!open || read() !== snapshot) return;
        hide(true);
        exportNow();
      });
    if (
      open &&
      (openFailed || value.kind === "paused" || value.kind === "failed")
    )
      action("Recheck", recheck);
    if (!panel.isConnected) doc.body.append(panel);
    position();
    if (focused) panel.focus({ preventScroll: true });
  }
  function paint() {
    const next = read() ?? fallback;
    if (value === next && button.dataset.state) return;
    resetAction();
    value = next;
    button.dataset.state = value.kind;
    button.setAttribute(
      "aria-label",
      ["Obsidian", value.text, extraFilename()].filter(Boolean).join(" · "),
    );
    path.setAttribute("d", "M4 2.5h8l4 4v11H4z " + symbols[value.kind]);
    if (panel.isConnected) render();
  }
  // At narrow widths the native Return slot is normally empty. Moving
  // the button there keeps visual and native roving keyboard order aligned.
  const narrow = w.matchMedia("(max-width: 369px)");
  function restoreButton() {
    button.focus({ preventScroll: true });
    // Zotero 10 remembers a toolbar index, so focus() after a slot change
    // can land on the old index. Advance its own roving focus to our new
    // position. Never send keys to an editor or leave this toolbar.
    const bar = button.closest(".toolbar");
    if (!bar || doc.activeElement === button) return;
    const controls = Array.from(
      bar.querySelectorAll("button:not([disabled])"),
    ).filter((el) => !el.closest(".popup"));
    const from = controls.indexOf(doc.activeElement!),
      to = controls.indexOf(button);
    if (from < 0 || to < 0) return;
    const right = (to - from + controls.length) % controls.length;
    const key = right <= controls.length / 2 ? "ArrowRight" : "ArrowLeft";
    for (let i = 0; i < Math.min(right, controls.length - right); i++) {
      if (
        !doc.hasFocus() ||
        !bar.contains(doc.activeElement) ||
        doc.activeElement === button
      )
        break;
      bar.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true }));
    }
  }
  function attach() {
    const start = doc.querySelector(".toolbar > .start");
    const end = doc.querySelector(".toolbar > .end");
    const slot =
      narrow.matches && start && !start.querySelector("button:not(.olv-status)")
        ? start
        : end;
    if (slot && button.parentElement !== slot) {
      const focused = doc.activeElement === button && doc.hasFocus();
      slot.prepend(button);
      if (focused && doc.hasFocus()) restoreButton();
    }
    if (!button.isConnected) hide();
    else if (panel.isConnected) position();
  }
  const observer = new w.MutationObserver((changes) => {
    if (
      !button.isConnected ||
      changes.some(({ target }) =>
        (target as Element).matches(
          ".toolbar, .toolbar > .start, .toolbar > .end",
        ),
      )
    )
      attach();
  });
  observer.observe(doc.querySelector("#editor-container") || doc.body, {
    subtree: true,
    childList: true,
  });
  function hint() {
    if (open) return;
    w.clearTimeout(timer);
    timer = w.setTimeout(() => {
      if (!doc.querySelector(".olv-menu,.olv-card,.link-popup,.toolbar .popup"))
        render();
    }, 250);
  }
  button.onmouseenter = button.onfocus = hint;
  button.onmouseleave = button.onblur = () => {
    if (!open) hide();
  };
  button.onmousedown = (e) => e.preventDefault();
  button.onclick = (event) => {
    const direct = (mac ? event.metaKey : event.ctrlKey) && canOpen();
    if (open) {
      if (direct) void launch();
      else hide(true);
      return;
    }
    w.clearTimeout(timer);
    const editor = (w as any).wrappedJSObject?._currentEditorInstance
      ?._editorCore;
    if (doc.querySelector(".link-popup"))
      editor?.view.state.link$?.popup?.cancel?.();
    previous = doc.activeElement as HTMLElement;
    open = true;
    button.setAttribute("aria-expanded", "true");
    render();
    panel.focus({ preventScroll: true });
    if (direct) void launch();
  };
  function outside(e: Event) {
    const node = e.target as Node;
    if (
      (timer || panel.isConnected) &&
      !button.contains(node) &&
      !panel.contains(node)
    )
      hide();
  }
  function escape(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.isComposing || !panel.isConnected) return;
    if (open) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    hide(open);
  }
  const blur = () => hide();
  doc.addEventListener("keydown", escape, true);
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("focusin", outside, true);
  w.addEventListener("blur", blur);
  w.addEventListener("resize", attach);
  attach();
  paint();
  return {
    paint,
    clean() {
      observer.disconnect();
      button.onmouseenter =
        button.onmouseleave =
        button.onfocus =
        button.onblur =
          null;
      button.onmousedown = button.onclick = null;
      doc.removeEventListener("keydown", escape, true);
      doc.removeEventListener("pointerdown", outside, true);
      doc.removeEventListener("focusin", outside, true);
      w.removeEventListener("blur", blur);
      w.removeEventListener("resize", attach);
      const ownsFocus =
        doc.hasFocus() &&
        (doc.activeElement === button || panel.contains(doc.activeElement));
      const target =
        previous !== button && previous?.isConnected && previous !== doc.body
          ? previous
          : (doc.querySelector<HTMLElement>(
              ".toolbar button:not(.olv-status):not(:disabled)",
            ) ?? doc.querySelector<HTMLElement>(".primary-editor"));
      hide();
      button.remove();
      if (ownsFocus && doc.hasFocus()) target?.focus({ preventScroll: true });
    },
  };
}
