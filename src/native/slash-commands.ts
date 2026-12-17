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
// A compact unit is also legal division. Only a real sentence ending
// immediately after the unit can override the operator interpretation.
const unitEnding = /^\/\p{L}[\p{L}\p{M}]*[.!?。！？]/u;
const variable = /^\p{L}\p{M}*\p{N}*!*$/u;
const listPrefix = /^(?:[\p{L}\p{M}\p{N}]+\s*[,，、;；:：]\s*)+/u;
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

export function crossesPriceSentence(text: string, before = "") {
  const { open, opener, quotes } = scanSource(before, "$" + text);
  // The nearest dollar can already be the closer of a seeded pair.
  // Only a price-like left side with a gap can still yield its dollar
  // to an independent formula, as in "Cost $25 each$ 2 xy + z$".
  if (open === "$") {
    const value = numeral.exec(opener);
    if (!value) return true;
    const unit = opener.slice(value[0].length);
    const spacedPrice =
      /\s$/.test(unit) ||
      (/^\s/.test(text) &&
        /^\s+[\p{L}\p{M}]+$/u.test(unit) &&
        !variable.test(unit.trimStart()));
    if (!spacedPrice) return true;
  }
  const amount = numeral.exec(text);
  const tail = text.slice(amount?.[0].length ?? 0);
  if (
    amount &&
    !unitEnding.test(tail) &&
    (!/^[\s\p{P}]/u.test(tail) || continuesMath(tail))
  )
    return false;
  return (!!amount || open === "$") && sentenceEnds(tail, quotes);
}

// Consume wiki labels, escapes and apostrophes within Latin words whole.
const sourceTokens =
  /\\.|\[\[[^\[\]]*\]\]|`+|\p{Script=Latin}['’](?=\p{Script=Latin})|\$\$?|[(){}[\].!?。！？"'「」『』“”‘’«»‹›]/gu;

function* sentenceTokens(text: string) {
  let code = "";
  for (const match of text.matchAll(sourceTokens)) {
    const token = match[0];
    if (token.startsWith("`")) {
      if (!code) code = token;
      else if (token === code) code = "";
    } else if (!code && (token.length === 1 || token === "$$")) yield match;
  }
}

const quotePairs: Record<string, string> = {
  "「": "」",
  "『": "』",
  "“": "”",
  "‘": "’",
  '"': '"',
  "'": "'",
  "«": "»",
  "‹": "›",
};

function trackQuote(quotes: string[], token: string) {
  if (quotes.at(-1) === token) quotes.pop();
  else if (quotePairs[token]) quotes.push(quotePairs[token]);
}

// Look ahead only within this candidate. A quote opened in "$2 xy + 「z。」$"
// belongs to the formula and cannot close an earlier quotation.
function closesOuterQuote(
  outer: readonly string[],
  body: string,
  marks: string,
) {
  let remaining = outer.length;
  const inner: string[] = [];
  for (const { 0: token, index } of sentenceTokens(body + marks)) {
    if (!inner.length && token === outer[remaining - 1]) {
      if (index >= body.length) return true;
      remaining--;
    } else trackQuote(inner, token);
  }
  return false;
}

// When either side of a dollar could be math, require a clear closer
// on the right. In "$2 x$的值$ (a + b)$" the third dollar opens a group.
function clearCloser(rest: string) {
  if (!/^\$(?=$|[\s\p{Pe}\p{Pf}\p{Terminal_Punctuation}])/u.test(rest))
    return false;
  const after = rest.slice(1).trimStart();
  return (
    !numeral.test(after) &&
    !continuesMath(after) &&
    !startsExpression(after.replace(listPrefix, ""))
  );
}

function sentenceEnds(
  tail: string,
  quotes: readonly string[],
  competing = false,
) {
  let depth = 0;
  for (const { 0: token, index } of sentenceTokens(tail)) {
    if (token.startsWith("$")) break;
    if ("([{".includes(token)) depth++;
    else if (")]}".includes(token)) depth = Math.max(0, depth - 1);
    else if (!depth && /[.!?。！？]/.test(token)) {
      // In (“Cost $25 each + tax.”) the gap follows the closing marks.
      // Check for an attached math closer after those marks too.
      const after = tail.slice(index + 1);
      const marks = /^["'\p{Pf}\p{Pe}]+/u.exec(after)?.[0] ?? "";
      const rest = after.slice(marks.length);
      const fullWidth = /[。！？]/.test(token);
      if (rest.startsWith("$")) {
        // A competing numeric span may already have closed before Han
        // prose. A new opener after that sentence cannot close it again.
        if (competing && fullWidth && !clearCloser(rest)) return true;
        if (
          fullWidth &&
          marks &&
          quotes.length &&
          closesOuterQuote(quotes, tail.slice(0, index + 1), marks)
        )
          return true;
        continue;
      }
      if (fullWidth) return true;
      if (rest && !/^\s/.test(rest)) continue;
      if (token === "!" && continuesMath(rest)) continue;
      return true;
    }
  }
  return false;
}

// Use ProseMirror offsets, including the full size of atoms with content.
// U+0000 masks same-line native content without ending prose quotes.
// Hard breaks and other opaque leaves still reset all source context.
export function completionPrefix({ parent, parentOffset }: any) {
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
      : node.type?.name === "math_inline";
    if (masked) text += "\0".repeat(size);
    else text += node.isText ? node.text.slice(0, size) : "\uFFFC".repeat(size);
  }
  return text;
}

function startsPrice(source: string, index: number, quotes: readonly string[]) {
  const text = source.slice(index + 1);
  const amount = numeral.exec(text);
  if (!amount) return false;
  // Consume the whole numeral before checking its boundary. A decimal
  // point in "$2.5x" must not be reinterpreted as trailing punctuation.
  const tail = text.slice(amount[0].length);
  if (tail && !/^[\s\p{P}]/u.test(tail)) return false;
  if (unitEnding.test(tail)) return sentenceEnds(tail, quotes);
  if (continuesMath(tail)) return false;
  if (startsExpression(tail)) return sentenceEnds(tail, quotes);

  // A closing dollar on a single adjacent term disambiguates "$2 x$".
  // Han prose can follow that closer without an intervening space.
  // Keep the exception local to this amount. In "$25 each$ x + y" the
  // operator on the right instead identifies a new spaced expression.
  const term =
    /^\s*([\p{L}\p{M}\p{N}]+!*|!+)\$(?=$|[\s\p{Pe}\p{Pf}\p{Terminal_Punctuation}\p{Script=Han}])/u.exec(
      tail,
    );
  if (!term) return true;
  // Prefer a tightly closed variable, or a product embedded between
  // Han characters, before looking to the right. A Han character can
  // itself be a word ("设"), so leave such units ambiguous.
  const after = tail.slice(term[0].length);
  if (
    !/\p{Script=Han}/u.test(term[1]) &&
    (variable.test(term[1]) ||
      (/^\p{Script=Han}/u.test(after) &&
        /\p{Script=Han}$/u.test(source.slice(Math.max(0, index - 2), index))))
  )
    return false;
  const right = after.trimStart();
  if (startsExpression(right)) return true;
  if (!/^\p{Script=Han}/u.test(right)) return false;

  // The same dollar can open a Han formula after a price. Read a list
  // of operands as a unit: "$甲,乙 \in S$" continues just like "$甲 \in S$".
  // Stop at the first unrelated token, including another delimiter.
  const last = right.replace(listPrefix, "");
  if (last !== right && startsExpression(last))
    return !sentenceEnds(right, quotes, true);

  // A tight single closer can also settle "$甲,乙$".
  const rest = last.replace(/^[\p{L}\p{M}\p{N}]+/u, "");
  return last !== rest && clearCloser(rest);
}

// The editor represents hard breaks and other inline leaves with U+FFFC.
// A source delimiter on the far side of one cannot enclose this query.
function sourceLine(before: string) {
  return before.slice(
    Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\uFFFC")) + 1,
  );
}

// Use the same price decisions for completion and for the quotation context
// passed to Markdown. Earlier amounts leave intervening prose visible.
function scanSource(before: string, lookahead = "") {
  const runs = sourceLine(before).split(/\0+/);
  const quotes: string[] = [];
  let open = "",
    start = 0;
  for (let i = 0; i < runs.length; i++) {
    // Native runs are opaque to delimiters, but a quotation outside
    // an inline atom can still close on the other side of it.
    open = "";
    const line = runs[i];
    const source = i === runs.length - 1 ? line + lookahead : line;
    for (const { 0: token, index } of line.matchAll(sourceTokens)) {
      if (open) {
        if (token === open) open = "";
      } else if (token.startsWith("`") || token === "$$") {
        open = token;
      } else if (token === "$") {
        if (!startsPrice(source, index, quotes)) {
          open = token;
          start = index + 1;
        }
      } else if (token.length === 1) trackQuote(quotes, token);
    }
  }
  const opener = open === "$" ? runs[runs.length - 1].slice(start) : "";
  return { open, opener, quotes };
}

// Find both endpoints among source tokens. A protected dollar can be
// inside the expression but can never start or finish it. An empty body
// tells the caller to suppress Zotero's retry of a rejected pair on space.
export function inlineMathBody(source: string) {
  const line = sourceLine(source);
  const offset = line.lastIndexOf("\0") + 1;
  const run = line.slice(offset);
  const end = run.length - 1;
  if (run[end] !== "$" || run.indexOf("$") === end) return;
  let start = -1,
    display = false;
  for (const { 0: token, index } of sentenceTokens(run)) {
    if (token === "$$") {
      display = !display;
      start = -1;
    } else if (!display && token === "$") {
      if (index === end && start >= 0) {
        const body = run.slice(start + 1, end);
        return crossesPriceSentence(body + "$", line.slice(0, offset + start))
          ? ""
          : body;
      }
      start = index;
    }
  }
  if (!display && !run.endsWith("$$")) return "";
}

export function inInlineSource(before: string) {
  return !!scanSource(before).open;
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
