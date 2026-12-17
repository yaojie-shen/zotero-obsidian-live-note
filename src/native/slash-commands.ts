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

export type Command = (typeof commands)[number];

export function filterCommands(query: string) {
  const q = query.toLowerCase();
  return commands.filter(([, label, , synonyms]) =>
    (label.toLowerCase() + " " + synonyms)
      .split(" ")
      .some((word) => word.startsWith(q)),
  );
}

const numeral = /^\d+(?:,\d{3})*(?:\.\d+)?/;
const texControl = /^\\[^$`]/u;

// A TeX control sequence can be a word or a single symbol (including
// whitespace). Postfix factorials can precede another operator, but a
// sentence ending in "$25!" alone is still compatible with a price.
function continuesMath(tail: string, allowGroup = true) {
  const next = tail.trimStart().replace(/^!+\s*/, "");
  if (next.startsWith("[[")) return false;
  if (/^[({\[]/.test(next)) {
    // "$2 (x + y)" continues the expression. In "$25 ($x$)" the
    // group starts a new, independently delimited span.
    return allowGroup && !/^(?:\$|`|\[\[)/.test(next.slice(1).trimStart());
  }
  if (texControl.test(next)) return true;
  // A separator between amounts ("$25 each + $10") or before a new
  // formula does not join the two dollars into one math span.
  return /^[\p{Sm}·*\/^_-](?!\s+\$)/u.test(next);
}

// Read one contiguous operand, never searching through later prose.
// A product like "xy" can also be a word, so require an explicit
// continuation after it. "each (today)" alone is still ordinary prose.
function startsExpression(text: string) {
  const next = text.trimStart();
  if (texControl.test(next)) return true;
  const number = numeral.exec(next);
  if (number) return continuesMath(next.slice(number[0].length));
  const product = /^\p{L}[\p{L}\p{M}\p{N}]*/u.exec(next)?.[0];
  if (!product) return false;
  const singleLetter = /^\p{L}\p{M}*$/u.test(product);
  return continuesMath(next.slice(product.length), singleLetter);
}

// Only an amount followed by prose-like text needs this disambiguation.
// Look no farther than its first unescaped dollar. Ignore punctuation in
// groups, wiki labels and code, and keep punctuation attached to a closer.
export function crossesPriceSentence(text: string) {
  const amount = numeral.exec(text);
  if (!amount) return false;
  const tail = text.slice(amount[0].length);
  return /^[\s\p{P}]/u.test(tail) && !continuesMath(tail) && sentenceEnds(tail);
}

function sentenceEnds(tail: string) {
  let code = "",
    depth = 0;
  for (const { 0: token, index } of tail.matchAll(
    /\\.|\[\[[^\[\]]*\]\]|`+|[$(){}[\].!?。！？]/g,
  )) {
    if (token.startsWith("`")) {
      if (!code) code = token;
      else if (token === code) code = "";
      continue;
    }
    if (code || token.length > 1) continue;
    if (token === "$") break;
    if ("([{".includes(token)) depth++;
    else if (")]}".includes(token)) depth = Math.max(0, depth - 1);
    else if (!depth) {
      // In (“Cost $25 each + tax.”) the gap follows the closing marks.
      // Check for an attached math closer after those marks too.
      const rest = tail.slice(index + 1).replace(/^["'\p{Pf}\p{Pe}]+/u, "");
      if (rest.startsWith("$")) continue;
      if (/[。！？]/.test(token)) return true;
      if (rest && !/^\s/.test(rest)) continue;
      if (token === "!" && continuesMath(rest)) continue;
      return true;
    }
  }
  return false;
}

// Use ProseMirror offsets, including the full size of atoms with content.
// An opaque run ends the preceding source context. Emphasis stays transparent.
export function completionPrefix({ parent, parentOffset }: any) {
  let text = "";
  // Get children directly from the editor. Gecko hides ProseMirror
  // prototype getters on nodes passed back through a privileged callback.
  for (let i = 0; text.length < parentOffset && i < parent.childCount; i++) {
    const node = parent.child(i);
    const size = Math.min(node.nodeSize, parentOffset - text.length);
    const opaque =
      !node.isText ||
      node.marks.some(
        (m: any) => m.type.name === "code" || m.type.name === "link",
      );
    text += opaque ? "\uFFFC".repeat(size) : node.text.slice(0, size);
  }
  return text;
}

function startsPrice(text: string) {
  const amount = numeral.exec(text);
  if (!amount) return false;
  // Consume the whole numeral before checking its boundary. A decimal
  // point in "$2.5x" must not be reinterpreted as trailing punctuation.
  const tail = text.slice(amount[0].length);
  if (tail && !/^[\s\p{P}]/u.test(tail)) return false;
  if (continuesMath(tail)) return false;
  if (startsExpression(tail)) return sentenceEnds(tail);

  // A closing dollar on a single adjacent term disambiguates "$2 x$".
  // Keep the exception local to this amount. In "$25 each$ x + y" the
  // operator on the right instead identifies a new spaced expression.
  const term =
    /^\s*(?:[\p{L}\p{M}\p{N}]+!*|!+)\$(?=$|[\s\p{Pe}\p{Pf}\p{Terminal_Punctuation}])/u.exec(
      tail,
    );
  if (!term) return true;
  return startsExpression(tail.slice(term[0].length));
}

// The editor represents hard breaks and other inline leaves with U+FFFC.
// A source delimiter on the far side of one cannot enclose this query.
export function inInlineSource(before: string) {
  const line = before.slice(
    Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\uFFFC")) + 1,
  );
  let open = "";
  // Consume escapes and complete wikilinks whole, including their labels.
  for (const { 0: token, index } of line.matchAll(
    /\\.|\[\[[^\[\]]*\]\]|`+|\$\$?/g,
  )) {
    if (token.startsWith("\\") || token.startsWith("[[")) continue;
    if (open) {
      if (token === open) open = "";
    } else if (token !== "$" || !startsPrice(line.slice(index + 1))) {
      open = token;
    }
  }
  return !!open;
}

export function slashBoundary(before: string, hardBreak: boolean) {
  if (hardBreak) return true;
  return (
    (!before || /\s$/.test(before)) &&
    !/\[\[[^\]\n\uFFFC]*$|\]\([^)\n\uFFFC]*$/.test(before) &&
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
    switch (id) {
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

export function runCommand(view: any, start: number, [id]: Command, w: Window) {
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
