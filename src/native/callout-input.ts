import {
  apply,
  enclosing,
  header,
  removalOptions,
  remove,
  select,
} from "./callout";

declare function into(value: object, w: Window): any;
declare function expose(fn: Function, w: Window): any;

// Zotero 10 runs a formula keymap immediately after its input rules. It
// dispatches a conversion and returns false to let the next keymap split
// the paragraph. Capture that native transaction so the title transition
// can finish it without invoking the generic split or parsing TeX here.
function convertOnEnter(view: any, event: KeyboardEvent, w: Window) {
  const { state } = view;
  const plugins = state.plugins;
  for (let i = 1; i < plugins?.length; i++) {
    if (!plugins[i - 1].spec.isInputRules) continue;
    const run = plugins[i].props.handleKeyDown;
    if (!run) return;
    let result: any;
    const sink = into({}, w).wrappedJSObject;
    sink.state = state;
    sink.dispatch = expose((wrapped: any) => {
      const tr = wrapped.wrappedJSObject || wrapped;
      if (
        tr.docChanged &&
        tr.before === state.doc &&
        tr.selection.$head.nodeBefore?.type === state.schema.nodes.math_inline
      )
        result = tr;
    }, w);
    run(sink, event);
    return result;
  }
}

// Escaped dollars already classified by the input layer use this same
// transition without replaying Zotero's Enter keymap.
export function enterTitle(
  view: any,
  native?: { event: KeyboardEvent; w: Window },
) {
  const { selection, schema } = view.state;
  const { $head, head } = selection;
  if (!selection.empty || !$head || $head.depth < 2 || $head.index(-1) !== 0)
    return false;
  const h = enclosing($head);
  if (!h || $head.start() !== h.start || head > h.end) return false;
  const converted =
    native && $head.nodeBefore?.text?.endsWith("$")
      ? convertOnEnter(view, native.event, native.w)
      : undefined;
  const tr = converted || view.state.tr;
  const pos = converted?.selection.head ?? Math.max(head, h.title);
  if (
    head === h.end &&
    (head < $head.end() ||
      (h.node.childCount > 1 &&
        h.node.child(1).type === schema.nodes.paragraph))
  ) {
    select(view, tr, pos + (head < $head.end() ? 1 : 2));
    if (converted) apply(view, tr, true);
    else view.dispatch(tr.scrollIntoView());
  } else apply(view, select(view, tr.split(pos), pos + 2), true);
  return true;
}

// Let the document's slash and link handlers run first. Handle only native
// paragraph boundaries, never the nested editor inside a math atom.
export function bindCalloutInput(doc: Document, log: (s: string) => void) {
  const view = (doc.defaultView as any).wrappedJSObject._currentEditorInstance
    ?._editorCore?.view;
  if (!view?.editable) return () => {};
  function active() {
    return (
      view.editable &&
      !view.isDestroyed &&
      !view.composing &&
      doc.activeElement?.classList.contains("primary-editor")
    );
  }
  function move(pos: number, anchor = pos) {
    const { tr } = view.state;
    view.dispatch(select(view, tr, anchor, pos).scrollIntoView());
    return true;
  }
  function command(e: KeyboardEvent) {
    const { selection, tr, doc: model, schema } = view.state;
    const { $head, head, empty } = selection;
    if (
      !$head ||
      selection.node ||
      !["paragraph", "heading", "codeBlock"].includes($head.parent.type.name)
    )
      return;
    const h = enclosing($head),
      p = $head.parent;
    const atTitle = h && $head.start() === h.start;
    // Gecko can use two DOM endpoints for this same offset. Start on the
    // visible run so Shift+Right selects the first real character.
    if (
      atTitle &&
      (empty || e.shiftKey) &&
      e.key === "ArrowRight" &&
      head <= h.title
    ) {
      if (head < h.title) return move(h.title, selection.anchor);
      const range = doc.getSelection();
      const el = range?.focusNode?.parentElement;
      if (
        el?.classList.contains("olv-marker") &&
        el.nextSibling?.nodeType === 3
      ) {
        if (empty) range?.collapse(el.nextSibling, 0);
        else range?.extend(el.nextSibling, 0);
      }
      return;
    }
    if (atTitle && head <= h.title && e.key === "ArrowLeft") {
      if (!empty && !e.shiftKey) return move(selection.from);
      if (e.shiftKey) {
        // Cross-block ranges skip the entire prefix in either direction.
        // A title-only cut must leave the hidden marker intact.
        if (selection.anchor < h.start || selection.anchor > $head.end()) {
          const prior = selection.constructor.findFrom(
            model.resolve(h.pos),
            -1,
            true,
          );
          return move(
            prior?.head ?? Math.min(h.start, selection.anchor),
            selection.anchor,
          );
        }
        return true;
      }
      const before = selection.constructor.near(model.resolve(h.pos), -1);
      if (before.from < h.pos)
        view.dispatch(tr.setSelection(before).scrollIntoView());
      else return move(h.title);
      return true;
    }
    if (!empty) return;
    if (atTitle && head <= h.title && e.key === "Backspace") {
      remove(
        view,
        h,
        !!(h.label || h.node.childCount > 1 || h.end < $head.end()) &&
          removalOptions(h, model.resolve(h.pos)).quote,
      );
      return true;
    }
    if (e.key === "Enter" && !e.shiftKey && h) {
      if (atTitle && head <= h.end) return enterTitle(view, { event: e, w });
      if (p.type !== schema.nodes.paragraph) return;
      if (
        !p.content.size &&
        $head.node(-1) === h.node &&
        $head.index(-1) === h.node.childCount - 1
      ) {
        const end = h.pos + h.node.nodeSize;
        const after = model.resolve(end);
        if (!after.parent.canReplaceWith(after.index(), after.index(), p.type))
          return;
        tr.delete($head.before(), $head.after());
        const next = tr.mapping.map(end);
        tr.insert(next, schema.nodes.paragraph.create());
        apply(view, select(view, tr, next + 1), true);
        return true;
      }
    }
    if (e.key === "Backspace" && !$head.parentOffset) {
      if (h && h.node === $head.node(-1) && $head.index(-1) === 1) {
        if (p.content.size || p.type !== schema.nodes.paragraph)
          return move($head.before() - 1);
        apply(
          view,
          select(
            view,
            tr.delete($head.before(), $head.after()),
            $head.before() - 1,
          ),
          true,
        );
        return true;
      }
      const prev = model.resolve($head.before()).nodeBefore;
      const last = prev && header(prev, $head.before() - prev.nodeSize);
      if (last) {
        if (p.content.size || p.type !== schema.nodes.paragraph)
          return move(last.end);
        apply(
          view,
          select(view, tr.delete($head.before(), $head.after()), last.end),
          true,
        );
        return true;
      }
    }
    if (e.key === "Delete" && head === $head.end()) {
      const next = model.resolve($head.after()).nodeAfter;
      const after = header(next, $head.after());
      if (after) return move(after.title);
      if (atTitle && next) {
        const to = selection.constructor.near(model.resolve($head.after()), 1);
        view.dispatch(tr.setSelection(to).scrollIntoView());
        return true;
      }
    }
  }
  function key(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      !e.cancelable ||
      e.isComposing ||
      e.keyCode === 229 ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      !["Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight"].includes(
        e.key,
      ) ||
      !active()
    )
      return;
    try {
      view.domObserver?.flush();
      normalize();
      if (command(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    } catch (e) {
      log("callout key: " + e);
    }
  }
  function titleCursor() {
    const { selection } = view.state;
    const cursor = selection.$cursor;
    if (
      !cursor ||
      cursor.depth < 2 ||
      cursor.index(-1) !== 0 ||
      cursor.node(-1).type.name !== "blockquote"
    )
      return;
    return enclosing(cursor);
  }
  function normalize() {
    if (!active()) return;
    const { selection, tr } = view.state;
    if (
      selection.$cursor === undefined ||
      !selection.$head ||
      !selection.$anchor
    )
      return;
    const safe = (point: any, other: number) => {
      if (point.depth < 2 || point.index(-1) !== 0) return point.pos;
      const h = enclosing(point);
      if (!h || point.pos < h.start || point.pos >= h.title) return point.pos;
      // Leave a whole block selection intact. Never start a title-only
      // cut or replacement in the middle of its source prefix.
      if (other < h.start || (point.pos === h.start && other > h.end))
        return h.start;
      return h.title;
    };
    const a = safe(selection.$anchor, selection.head),
      b = safe(selection.$head, selection.anchor);
    if (a !== selection.anchor || b !== selection.head)
      view.dispatch(select(view, tr, a, b));
  }
  function needsSpace(data: string) {
    const { selection } = view.state;
    if (!selection.$cursor || /^\s/.test(data)) return false;
    const h = titleCursor();
    return (
      h &&
      (h.fold || !/^[+-]$/.test(data)) &&
      selection.head === h.end &&
      h.title === h.end &&
      h.raw.length === h.end - h.start
    );
  }
  // A reopened title can end directly after "]". Gecko would otherwise
  // compose inside the invisible marker and send provisional, malformed
  // source to history. Place the real DOM caret just outside that run.
  // Keep the preedit in Gecko and observe it as one edit only on commit.
  let finish: ((text: string) => void) | undefined;
  function startComposition(e: CompositionEvent) {
    if (finish || e.target !== doc.activeElement || !active()) return;
    const h = titleCursor();
    if (!h || view.state.selection.head !== h.title) return;
    const range = doc.getSelection();
    if (h.title < h.end) {
      // At a split mark Gecko can start preedit inside the transparent
      // separator. Use the visible DOM side of the same model position.
      if (range?.focusNode?.parentElement?.classList.contains("olv-marker")) {
        const { node, offset } = view.domAtPos(h.title, 1);
        range.collapse(node, offset);
      }
      return;
    }
    const title = view.nodeDOM(h.pos + 1) as HTMLElement;
    const label = title?.querySelector<HTMLElement>(".olv-label");
    const marker = title?.querySelectorAll(".olv-marker");
    const last = marker?.[marker.length - 1];
    if (
      !label ||
      !last ||
      !range ||
      !view.domObserver?.stop ||
      !view.domObserver?.start ||
      !view.docView?.markDirty
    )
      return;
    const { doc: model } = view.state;
    finish = (text) => {
      finish = undefined;
      label.hidden = false;
      if (view.isDestroyed) return;
      view.domObserver.start();
      // Gecko can commit after a selection change. Insert only at the
      // original title, never over the new selection or in a changed doc.
      if (!text || view.state.doc !== model) return;
      const gap =
        h.title > h.start + h.raw.length || /^\s/.test(text) ? "" : " ";
      view.docView.markDirty(h.start, h.end);
      apply(view, view.state.tr.insertText(gap + text, h.end, h.end), true);
    };
    try {
      view.domObserver.stop();
      label.hidden = true;
      const r = doc.createRange();
      r.setStartAfter(last);
      r.collapse(true);
      range.removeAllRanges();
      range.addRange(r);
    } catch (error) {
      finish("");
      log("callout composition: " + error);
    }
  }
  function endComposition(e: CompositionEvent) {
    // ProseMirror has cleared its composition flag in the target listener.
    finish?.(e.data);
  }
  function resume() {
    finish?.("");
  }
  function before(e: InputEvent) {
    // Gecko deletes a newly selected range before updating the original
    // preedit, even on cancellation. Protect it without cancelling IME.
    if (
      finish &&
      e.isComposing &&
      e.inputType === "insertCompositionText" &&
      e.target === doc.activeElement &&
      !view.state.selection.empty
    ) {
      const range = doc.getSelection();
      if (range && !range.isCollapsed) range.collapseToStart();
      return;
    }
    if (
      !active() ||
      e.isComposing ||
      e.defaultPrevented ||
      !e.cancelable ||
      e.inputType !== "insertText" ||
      !e.data
    )
      return;
    normalize();
    if (!needsSpace(e.data)) return;
    e.preventDefault();
    e.stopPropagation();
    view.dispatch(view.state.tr.insertText(" " + e.data));
  }
  // Modify only the incoming inline slice. This preserves the host paste
  // transaction (including rich marks and undo) on older, unspaced titles.
  const w = doc.defaultView!;
  // transformPasted also runs for a drop. Only the actual destination
  // can need a separator, irrespective of the current selection.
  let drop: { bare: boolean } | undefined;
  function dropping(e: DragEvent) {
    const token = (drop = { bare: false });
    w.setTimeout(() => {
      if (drop === token) drop = undefined;
    }, 0);
    if (!view.dom.contains(e.target)) return;
    const pos = view.posAtCoords(
      into({ left: e.clientX, top: e.clientY }, w),
    )?.pos;
    if (pos === undefined) return;
    const h = enclosing(view.state.doc.resolve(pos));
    drop.bare = !!h && pos === h.end && h.end === h.start + h.raw.length;
  }
  let installed: any;
  if (view.props && !view.props.transformPasted) {
    const props = into({}, w).wrappedJSObject;
    props.transformPasted = expose((wrapped: any) => {
      const slice = wrapped.wrappedJSObject || wrapped;
      if (drop ? !drop.bare : !active() || !needsSpace("text")) return slice;
      const first = slice.content.firstChild;
      const inline =
        slice.openStart === 1 && first?.type.name === "paragraph"
          ? first.firstChild
          : first;
      if (!inline?.isInline || /^\s/.test(inline.text || "")) return slice;
      const gap = slice.content.constructor.from(view.state.schema.text(" "));
      return slice.insertAt(0, gap) ?? slice;
    }, w);
    view.setProps(props);
    installed = view.props.transformPasted;
  }
  doc.addEventListener("drop", dropping, true);
  doc.addEventListener("compositionstart", startComposition, true);
  doc.addEventListener("compositionend", endComposition, false);
  doc.addEventListener("cut", normalize, true);
  doc.addEventListener("paste", normalize, true);
  doc.addEventListener("blur", resume, true);
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("beforeinput", before, true);
  doc.addEventListener("selectionchange", normalize);
  return () => {
    resume();
    if (
      installed &&
      !view.isDestroyed &&
      view.props.transformPasted === installed
    )
      view.setProps(into({ transformPasted: undefined }, w).wrappedJSObject);
    doc.removeEventListener("drop", dropping, true);
    doc.removeEventListener("compositionstart", startComposition, true);
    doc.removeEventListener("compositionend", endComposition, false);
    doc.removeEventListener("cut", normalize, true);
    doc.removeEventListener("paste", normalize, true);
    doc.removeEventListener("blur", resume, true);
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("beforeinput", before, true);
    doc.removeEventListener("selectionchange", normalize);
  };
}
