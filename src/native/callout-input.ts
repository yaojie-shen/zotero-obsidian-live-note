import { apply, enclosing, header, remove, select } from "./callout";

declare function into(value: object, w: Window): any;
declare function expose(fn: Function, w: Window): any;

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
  function move(pos: number, extend = false) {
    const { tr, selection } = view.state;
    view.dispatch(
      select(view, tr, extend ? selection.anchor : pos, pos).scrollIntoView(),
    );
    return true;
  }
  function command(e: KeyboardEvent) {
    const { selection, tr, doc: model, schema } = view.state;
    const { $head, head, empty } = selection;
    if (!$head || $head.parent.type !== schema.nodes.paragraph) return;
    const h = enclosing($head),
      p = $head.parent;
    const atTitle = h && $head.start() === h.start;
    if (atTitle && head <= h.title && e.key === "ArrowLeft") {
      const before = selection.constructor.near(model.resolve(h.pos), -1);
      if (before.from < h.pos && before.$cursor)
        return move(before.head, e.shiftKey);
      return move(h.title, e.shiftKey);
    }
    if (!empty) return;
    if (atTitle && head <= h.title && e.key === "Backspace") {
      remove(
        view,
        h,
        !!(h.label || h.node.childCount > 1 || h.end < $head.end()),
      );
      return true;
    }
    if (e.key === "Enter" && !e.shiftKey && h) {
      if (atTitle && head <= h.end) {
        if (head === h.end) {
          if (head < $head.end()) return move(head + 1);
          if (
            h.node.childCount > 1 &&
            h.node.child(1).type === schema.nodes.paragraph
          )
            return move(head + 2);
        }
        const pos = Math.max(head, h.title);
        apply(view, select(view, tr.split(pos), pos + 2), true);
        return true;
      }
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
        if (p.content.size) return move($head.before() - 1);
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
        if (p.content.size) return move(last.end);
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
      !["Backspace", "Delete", "Enter", "ArrowLeft"].includes(e.key) ||
      !active()
    )
      return;
    try {
      view.domObserver.flush();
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
    const { selection } = view.state;
    const h = titleCursor();
    if (h && selection.head >= h.start && selection.head < h.title)
      move(h.title);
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
  // Older notes can end directly after "]". Supply the separator only on
  // actual input. Let Gecko insert and update the composition string itself.
  function composition(e: CompositionEvent) {
    if (
      e.target === doc.activeElement &&
      doc.activeElement?.classList.contains("primary-editor") &&
      e.data &&
      needsSpace(e.data)
    )
      view.dispatch(view.state.tr.insertText(" "));
  }
  function before(e: InputEvent) {
    if (
      !active() ||
      e.isComposing ||
      e.defaultPrevented ||
      !e.cancelable ||
      e.inputType !== "insertText" ||
      !e.data
    )
      return;
    if (!needsSpace(e.data)) return;
    e.preventDefault();
    e.stopPropagation();
    view.dispatch(view.state.tr.insertText(" " + e.data));
  }
  // Modify only the incoming inline slice. This preserves the host paste
  // transaction (including rich marks and undo) on older, unspaced titles.
  const w = doc.defaultView!;
  let installed: any;
  if (view.props && !view.props.transformPasted) {
    const props = into({}, w).wrappedJSObject;
    props.transformPasted = expose((wrapped: any) => {
      const slice = wrapped.wrappedJSObject || wrapped;
      if (!active() || !needsSpace("text")) return slice;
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
  doc.addEventListener("compositionupdate", composition, true);
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("beforeinput", before, true);
  doc.addEventListener("selectionchange", normalize);
  return () => {
    if (
      installed &&
      !view.isDestroyed &&
      view.props.transformPasted === installed
    )
      view.setProps(into({ transformPasted: undefined }, w).wrappedJSObject);
    doc.removeEventListener("compositionupdate", composition, true);
    doc.removeEventListener("keydown", key, true);
    doc.removeEventListener("beforeinput", before, true);
    doc.removeEventListener("selectionchange", normalize);
  };
}
