import { calloutMarker } from "../core/markers";

export function firstLine(p: any) {
  let size = 0;
  for (let i = 0; i < p.childCount; i++) {
    const child = p.child(i);
    if (child.type.name === "hardBreak") break;
    size += child.nodeSize;
  }
  const line = p.textBetween(0, size, "", "\uFFFC");
  return { line, size };
}

// Only a plain prefix in the first paragraph of a native quote is syntax.
// Positions are document offsets, even for titles containing inline atoms.
export function header(node: any, pos: number) {
  const p = node?.firstChild,
    first = p?.firstChild;
  if (
    node?.type.name !== "blockquote" ||
    p?.type.name !== "paragraph" ||
    !first?.isText ||
    first.marks.length
  )
    return;
  const { line, size } = firstLine(p);
  const match = calloutMarker(line);
  if (!match || !first.text.startsWith(match[0])) return;
  const [raw, id, fold] = match;
  // The marker must be plain, but its separator may span multiple marks.
  // Stop at the first non-text node, even if its own content starts with space.
  let length = raw.length;
  for (let i = 0; i < p.childCount; i++) {
    const run = p.child(i);
    if (!run.isText) break;
    const text = i ? run.text : run.text.slice(raw.length);
    const spaces = /^\s*/.exec(text)![0].length;
    length += spaces;
    if (spaces < text.length) break;
  }
  const start = pos + 2;
  return {
    node,
    pos,
    p,
    start,
    raw,
    id,
    fold,
    title: start + length,
    end: start + size,
    label: line.slice(length).trim(),
  };
}
export type Header = NonNullable<ReturnType<typeof header>>;

export function enclosing($pos: any) {
  for (let depth = $pos.depth - 1; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "blockquote")
      return header(node, $pos.before(depth));
  }
}

// A single replacement can be followed immediately by ordinary typing.
// Close both history boundaries without creating a second undo event.
export function apply(view: any, tr: any, scroll = false) {
  view.dispatch(
    (scroll ? tr.scrollIntoView() : tr).setMeta("closeHistory$", true),
  );
  view.dispatch(view.state.tr.setMeta("closeHistory$", true));
}

export function select(view: any, tr: any, anchor: number, head = anchor) {
  return tr.setSelection(
    view.state.selection.constructor.create(tr.doc, anchor, head),
  );
}

function fragment(node: any) {
  return node.content.constructor.from(node);
}

// At a plain quote convert the whole quote. In an existing callout a body
// paragraph can instead become a nested callout. Never replace half a list,
// a task's leading paragraph or the title of an enclosing callout.
export function target(selection: any) {
  const { $from, $to, node } = selection;
  if (
    node ||
    $from.depth < 1 ||
    $from.parent.type.name !== "paragraph" ||
    $to.parent.type.name !== "paragraph" ||
    (!$from.sameParent($to) &&
      ($from.depth !== $to.depth || $from.start(-1) !== $to.start(-1)))
  )
    return;
  const parent = $from.node(-1),
    first = $from.index(-1),
    last = $to.index(-1);
  if (parent.type.name === "blockquote") {
    const pos = $from.before(-1);
    if (!header(parent, pos)) {
      // Keep malformed or styled source available for manual repair.
      if (parent.firstChild?.textContent.startsWith("[!")) return;
      return { pos, end: pos + parent.nodeSize, quote: true };
    }
    if (!first) return;
  } else if (
    parent.type.name !== "doc" &&
    !(parent.type.name === "listItem" && first > 0)
  )
    return;
  if (
    !parent.canReplaceWith(first, last + 1, parent.type.schema.nodes.blockquote)
  )
    return;
  return { pos: $from.before(), end: $to.after(), quote: false };
}

export function insertCallout(view: any, id: string, start?: number) {
  const { selection, tr, schema } = view.state;
  const range = target(selection);
  if (!range) return;
  const { pos, end, quote } = range;
  const to = end - (start === undefined ? 0 : selection.from - start);
  if (start !== undefined) tr.delete(start, selection.from);
  const block = tr.doc.nodeAt(pos);
  let body = quote ? block.content : tr.doc.slice(pos, to).content;
  if (
    body.childCount === 1 &&
    body.firstChild.type === schema.nodes.paragraph &&
    !body.firstChild.content.size
  )
    body = body.cut(0, 0);
  const title = schema.nodes.paragraph.createChecked(
    null,
    schema.text("[!" + id + "] "),
  );
  const result = schema.nodes.blockquote.createChecked(
    quote ? block.attrs : null,
    fragment(title).append(body),
  );
  tr.replaceWith(pos, to, result);
  apply(view, select(view, tr, pos + title.nodeSize), true);
}

export function change(view: any, h: Header, id: string, fold = h.fold) {
  if (id === h.id && fold === h.fold) return;
  const { tr, schema, selection } = view.state;
  const next = "[!" + id + "]" + fold;
  tr.replaceWith(h.start, h.start + h.raw.length, schema.text(next));
  // Preserve even a backwards range, including an endpoint immediately
  // after a marker without a space. Native node selections map themselves.
  if (selection.$cursor !== undefined) {
    const map = (pos: number) =>
      pos < h.start ? pos : Math.max(pos, h.title) + next.length - h.raw.length;
    select(view, tr, map(selection.anchor), map(selection.head));
  }
  apply(view, tr);
}

// In a plain quote the first paragraph is syntax-sensitive again. A
// blank title can expose a marker in the body, or the title itself can
// start with one. Check the proposed first block before changing history.
export function wouldBeCallout(p: any) {
  return (
    p?.type.name === "paragraph" &&
    !!calloutMarker(firstLine(p).line.trimStart())
  );
}
function unmarked(h: Header) {
  const { p, node, start, title, end } = h;
  const body = node.content.cut(p.nodeSize);
  // A hard break underneath an empty title is a separator, not body text.
  const skip = title === end && end < start + p.content.size ? 1 : 0;
  const text = p.content.cut(title - start + skip);
  const keep = text.size || !body.size;
  const content = keep ? fragment(p.copy(text)).append(body) : body;
  return { content, skip, keep };
}

export function removalOptions(
  h: Header,
  at: any,
  content = unmarked(h).content,
) {
  const quote = !wouldBeCallout(content.firstChild);
  // Unwrapping the first child promotes that same paragraph to the
  // enclosing quote's marker position, changing the meaning of its siblings.
  const unwrap =
    quote || at.parent.type.name !== "blockquote" || at.index() !== 0;
  return { quote, unwrap };
}

export function remove(view: any, h: Header, quote: boolean) {
  const { tr, selection } = view.state;
  const { p, node, pos, start, title } = h;
  const { content, skip, keep } = unmarked(h);
  const parent = tr.doc.resolve(pos);
  const options = removalOptions(h, parent, content);
  if (!(quote ? options.quote : options.unwrap)) return;
  const result = quote ? fragment(node.copy(content)) : content;
  if (!parent.parent.canReplace(parent.index(), parent.index() + 1, result))
    return;
  tr.replaceWith(pos, pos + node.nodeSize, result);
  const boundary = pos + (quote ? 1 : 0);
  const first = boundary + 1;
  // Searching from the outside of the first block preserves NodeSelection
  // for a display formula. Its TeX content must not receive an outer caret.
  const atStart = () => selection.constructor.near(tr.doc.resolve(boundary), 1);
  const dropped = (n: number) =>
    !keep && n >= start && n <= start + p.content.size;
  const map = (n: number) => {
    if (n < pos || n >= pos + node.nodeSize) return tr.mapping.map(n);
    if (n <= start + p.content.size)
      return first + Math.max(0, n - title - skip);
    return n + result.size - node.nodeSize;
  };
  if (selection.empty && dropped(selection.head)) tr.setSelection(atStart());
  else if (selection.$cursor !== undefined) {
    const mapped = (n: number) => (dropped(n) ? atStart().from : map(n));
    const a = mapped(selection.anchor),
      b = mapped(selection.head);
    if (
      tr.doc.resolve(a).parent.isTextblock &&
      tr.doc.resolve(b).parent.isTextblock
    )
      select(view, tr, a, b);
    else tr.setSelection(atStart());
  } else if (
    selection.node &&
    selection.from >= pos &&
    selection.to <= pos + node.nodeSize
  ) {
    tr.setSelection(
      selection.constructor.near(
        tr.doc.resolve(selection.from === pos ? boundary : map(selection.from)),
        1,
      ),
    );
  }
  apply(view, tr);
}
