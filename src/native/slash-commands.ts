import { insertCallout, target, enclosing } from "./callout";
import { typeName, typeQuery } from "./presentation";
import type { Enabled } from "./input";

declare function into(value: object, w: Window): any;

// The editor supplies the schema, node classes and history. Do not load a
// second ProseMirror or dispatch separate delete and toolbar transactions.
const commands = [
  ["heading1", "Heading 1", "H1", "h1 title"],
  ["heading2", "Heading 2", "H2", "h2"],
  ["heading3", "Heading 3", "H3", "h3"],
  ["paragraph", "Paragraph", "¶", "text normal"],
  ["bulletList", "Bullet list", "•", "ul unordered list"],
  ["orderedList", "Numbered list", "1.", "ol ordered list"],
  ["blockquote", "Quote", "❝", "blockquote"],
  ["callout", "Callout", "", "callouts"],
  ["codeBlock", "Code block", "<>", "codeblock pre"],
  [
    "math_inline",
    "Inline math",
    "𝑥",
    "inlinemath equation mk",
  ],
  [
    "math_display",
    "Display math",
    "∑",
    "displaymath equation dm",
  ],
  [
    "links",
    "Vault link",
    "[[",
    "vaultlink wiki wikilink note",
  ],
  ["papers", "Paper link", "@", "paperlink cite citation"],
] as const;

export type Command =
  (typeof commands)[number] | readonly ["callout", string, "", "", string];

export function typeCommand(id: string): Command {
  return ["callout", typeName(id), "", "", id];
}

export function filterCommands(query: string) {
  const q = query.toLowerCase();
  const rows: Command[] = commands.filter(([, label, , synonyms]) =>
    (label.toLowerCase() + " " + synonyms)
      .split(" ")
      .some((word) => word.startsWith(q)),
  );
  if (q) {
    const ids = typeQuery(q);
    for (const id of ids) {
      if (id === q && id !== "quote") rows.unshift(typeCommand(id));
      else if (!rows.some((row) => row[0] === "callout" && !row[4]))
        rows.push(typeCommand(id));
    }
  }
  return rows;
}

// Use ProseMirror offsets, including the full size of atoms with content.
// U+0000 masks same-line native content.
// Only a hard break starts a new line in a paragraph.
export function completionPrefix(
  { parent, parentOffset }: any,
  highlight = false,
) {
  let text = "";
  // Get children directly from the editor. Gecko hides ProseMirror
  // prototype getters on nodes passed back through a privileged callback.
  for (let i = 0; text.length < parentOffset && i < parent.childCount; i++) {
    const node = parent.child(i);
    const size = Math.min(node.nodeSize, parentOffset - text.length);
    const masked = node.isText
      ? node.marks.some(
          (m: any) => m.type.name === "code" || m.type.name === "link",
        )
      : node.type?.name !== "hardBreak";
    // A highlight can span linked text. Preserve its width without
    // interpreting the label as dollars, backticks or highlight syntax.
    if (
      highlight &&
      node.isText &&
      node.marks.some((m: any) => m.type.name === "link") &&
      !node.marks.some((m: any) => m.type.name === "code")
    )
      text += "x".repeat(size);
    else if (masked) text += "\0".repeat(size);
    else text += node.isText ? node.text.slice(0, size) : "\uFFFC".repeat(size);
  }
  return text;
}

// Only unmatched source delimiters suppress completion. Native content,
// completed wikilinks and escaped characters do not supply delimiters.
function sourceContext(before: string, acrossMarks = false) {
  const line = before
    .split(acrossMarks ? /[\n\uFFFC]/ : /[\n\0\uFFFC]/)
    .at(-1)!;
  let open = "",
    plain = 0;
  for (const { 0: token, index } of line.matchAll(
    /\\.|\[\[[^\[\]]*\]\]|`+|\$\$?/g,
  )) {
    if (open) {
      // Inside a single-dollar span, $$ closes it and opens the next.
      if (token === open) {
        open = "";
        plain = index + token.length;
      }
    } else if (token.startsWith("`") || token.startsWith("$")) open = token;
  }
  return { open, line, plain };
}

export function inInlineSource(before: string) {
  return !!sourceContext(before).open;
}

export function escaped(source: string, at: number) {
  let i = at;
  while (source[i - 1] === "\\") i--;
  return (at - i) % 2 === 1;
}

// Track only Markdown destinations. A completed target cannot donate
// formatting delimiters to later prose, and an open one is still source.
function afterTargets(text: string) {
  let depth = 0,
    start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
      continue;
    }
    if (depth) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && --depth === 0) start = i + 1;
    } else if (text[i] === "]" && text[i + 1] === "(") {
      depth = 1;
      i++;
    }
  }
  return depth ? undefined : text.slice(start);
}

// The final ')' is pending. Only a balanced, single text destination
// following the rightmost label is eligible. Keep offsets in PM units.
export function trailingLink(source: string) {
  const mid = source.lastIndexOf("](");
  if (mid < 1 || escaped(source, mid)) return;
  const start = source.lastIndexOf("[", mid);
  if (start < 0) return;
  const label = source.slice(start + 1, mid),
    href = source.slice(mid + 2);
  if (
    !label.trim() ||
    /[\[\]\n\0\uFFFC]/.test(label) ||
    !href ||
    /[\s\0\uFFFC]/.test(href)
  )
    return;
  const prefix = source
    .slice(0, start)
    .split(/[\n\uFFFC]/)
    .at(-1)!;
  if (
    /[!\[]$/.test(prefix) ||
    escaped(source, start) ||
    sourceContext(prefix, true).open ||
    afterTargets(prefix) === undefined
  )
    return;
  const closing: string[] = [];
  for (let i = 0; i < href.length; i++) {
    const c = href[i];
    if (c === "\\") {
      if (++i === href.length) return;
    } else if (c === "(" || c === "[") closing.push(c === "(" ? ")" : "]");
    else if ((c === ")" || c === "]") && closing.pop() !== c) return;
  }
  if (!closing.length) return { label, href, length: source.length - start };
}

// A closing emphasis marker may only pair with an opener in the prose
// after the last formula. Leave the pending backtick for its own shortcut.
export function markdownTail(before: string) {
  // Opaque runs cannot supply formatting delimiters, but do not end
  // a formula or a link destination. Scan before clipping to prose.
  const { open, line, plain } = sourceContext(before, true);
  if (open.startsWith("$")) return "";
  const tail = afterTargets(line);
  return tail === undefined
    ? ""
    : line.slice(
        Math.max(plain, line.lastIndexOf("\0") + 1, line.length - tail.length),
      );
}

export function slashBoundary(before: string, hardBreak: boolean) {
  if (hardBreak) return true;
  return (
    (!before || /\s$/.test(before)) &&
    !/\[\[[^\]\n\0\uFFFC]*$|\]\([^)\n\0\uFFFC]*$/.test(before) &&
    !inInlineSource(before)
  );
}

export function available(
  state: any,
  start: number,
  enabled: Enabled,
  configured: boolean,
) {
  const {
    selection,
    schema: { nodes },
  } = state;
  const { $from, from } = selection;
  const block = $from.parent;
  if (start < $from.start() || from <= start || from - start > 33) return;
  const query = state.doc.textBetween(start, from, "\n", "\uFFFC");
  if (
    !/^\/[A-Za-z0-9]{0,32}$/.test(query) ||
    query.length !== from - start ||
    state.doc.rangeHasMark(start, from, state.schema.marks.code) ||
    state.doc.rangeHasMark(start, from, state.schema.marks.link)
  )
    return;
  const container = $from.node(-1),
    index = $from.index(-1);
  const accepts = (type: any) =>
    type && container.canReplaceWith(index, index + 1, type);
  const remaining = block.content
    .cut(0, start - $from.start())
    .append(block.content.cut($from.parentOffset));
  return filterCommands(query.slice(1)).filter(([id]) => {
    if (
      enabled("callouts") &&
      $from.depth > 1 &&
      $from.index(-1) === 0 &&
      enclosing($from)?.p === block &&
      !["math_inline", "papers", "links"].includes(id)
    )
      return false;
    switch (id) {
      case "callout":
        return enabled("callouts") && nodes.blockquote && !!target(selection);
      case "links":
      case "papers":
        return configured && enabled(id);
      case "math_display":
        return (
          block.type === nodes.paragraph &&
          !remaining.size &&
          accepts(nodes[id])
        );
      case "math_inline":
        return (
          nodes[id] &&
          block.canReplaceWith($from.index(), $from.index(), nodes[id])
        );
      case "bulletList":
      case "orderedList":
      case "blockquote":
        return (
          $from.depth === 1 &&
          block.type === nodes.paragraph &&
          accepts(nodes[id]) &&
          (id === "blockquote" || nodes.listItem)
        );
      default: {
        const target = id.startsWith("heading") ? nodes.heading : nodes[id];
        return (
          accepts(target) &&
          target.validContent(remaining) &&
          !(id === "codeBlock" && block.attrs.align) &&
          (target !== block.type ||
            (target === nodes.heading && id !== "heading" + block.attrs.level))
        );
      }
    }
  });
}

export function runCommand(
  view: any,
  start: number,
  [id, , , , kind]: Command,
  w: Window,
) {
  if (id === "callout") return insertCallout(view, kind ?? "note", start);
  const {
    tr,
    selection,
    schema: { nodes },
  } = view.state;
  const { from, $from } = selection;
  // Zotero 10's history plugin key. Undo should restore the typed query,
  // even if the previous keystroke was within the history grouping interval.
  tr.setMeta("closeHistory$", true);
  if (id === "links" || id === "papers") {
    tr.insertText(id === "links" ? "[[" : "[[@", start, from);
  } else {
    tr.delete(start, from);
    const block = tr.doc.resolve(start).parent,
      pos = $from.before();
    switch (id) {
      case "math_inline":
      case "math_display": {
        const display = id === "math_display",
          anchor = display ? pos : start;
        tr.replaceWith(
          anchor,
          display ? pos + block.nodeSize : start,
          nodes[id].create(),
        );
        tr.setSelection(
          Object.getPrototypeOf(selection.constructor).fromJSON(
            tr.doc,
            into({ type: "node", anchor }, w),
          ),
        );
        break;
      }
      case "bulletList":
      case "orderedList":
      case "blockquote": {
        const quote = id === "blockquote";
        const child = quote ? block : nodes.listItem.createChecked(null, block);
        tr.replaceWith(
          pos,
          pos + block.nodeSize,
          nodes[id].createChecked(null, child),
        );
        tr.setSelection(
          selection.constructor.create(tr.doc, start + (quote ? 1 : 2)),
        );
        break;
      }
      default: {
        const heading = id.startsWith("heading");
        const attrs = heading
          ? into({ ...block.attrs, level: Number(id.at(-1)) }, w)
          : block.attrs;
        tr.setBlockType(
          start,
          start,
          heading ? nodes.heading : nodes[id],
          attrs,
        );
      }
    }
  }
  view.dispatch(tr.scrollIntoView());
}
