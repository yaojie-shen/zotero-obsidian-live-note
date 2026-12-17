import MarkdownIt from "markdown-it";
import katex from "katex";
import { properties } from "../core/locator";
const md = new MarkdownIt({ breaks: true, linkify: true });
md.validateLink = (url) =>
  !/^[a-z][a-z0-9+.-]*:/i.test(url) ||
  /^(https?|zotero|file|obsidian):\/\//i.test(url);
const esc = md.utils.escapeHtml;
export const math = (src: string, displayMode = false) =>
  katex.renderToString(src, {
    displayMode,
    throwOnError: false,
    strict: false,
    maxSize: 20,
    output: "html",
  });
function image(path: string, size = "") {
  const [w, h] = /^(\d+)(?:x(\d+))?$/.exec(size)?.slice(1) || [];
  return (
    '<img alt="' +
    esc(path) +
    '" data-asset="' +
    esc(path) +
    '" ' +
    (w ? 'width="' + w + '"' : "") +
    (h ? ' height="' + h + '"' : "") +
    ">"
  );
}
md.renderer.rules.image = (tokens, i) =>
  image(String(tokens[i].attrGet("src") || ""));
md.inline.ruler.before("link", "obsidian", (state, silent) => {
  const s = state.src.slice(state.pos);
  let html = "",
    m;
  if ((m = /^(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(s)))
    html = m[1]
      ? image(m[2], m[3])
      : '<a data-wiki="' + esc(m[2]) + '">' + esc(m[3] || m[2]) + "</a>";
  else if ((m = /^\$(?![\s$])((?:\\.|[^$\n\\])+?)(?<!\s)\$(?!\d)/.exec(s)))
    html = math(m[1]);
  else if ((m = /^==(.+?)==/.exec(s))) html = "<mark>" + esc(m[1]) + "</mark>";
  else if ((m = /^%%[\s\S]*?%%/.exec(s))) html = "";
  else if ((m = /^\[([ xX"Il])\](?=\s)/.exec(s))) {
    const c = m[1];
    html = /[ xX]/.test(c)
      ? '<input type="checkbox" ' + (c === " " ? "" : "checked") + ">"
      : '<b class="task">' + (c === '"' ? "❝" : c === "I" ? "ⓘ" : "↗") + "</b>";
  } else return false;
  if (!silent) state.push("html_inline", "", 0).content = html;
  state.pos += m[0].length;
  return true;
});
export const colors: Record<string, string> = {
  info: "#328bea",
  abstract: "#159fae",
  tip: "#139d92",
  question: "#d59d18",
  note: "#478bee",
  warning: "#ef8d32",
  important: "#9c67de",
  quote: "#888888",
  example: "#9064dd",
  success: "#33a664",
  danger: "#e04b54",
  bug: "#db4764",
};
export type Block = { from: number; to: number; kind: string; raw: string };
export function blocks(text: string) {
  const lines = text.split("\n"),
    out: Block[] = [];
  for (let i = 0, pos = 0; i < lines.length; i++) {
    const s = lines[i],
      start = i;
    let kind = "line";
    const end = (re: RegExp) => lines.findIndex((l, j) => j > i && re.test(l));
    if (!i && s.trim() === "---" && end(/^---\s*$/) > 0) {
      kind = "yaml";
      i = end(/^---\s*$/);
    } else if (/^\s*(?:```|~~~)/.test(s)) {
      kind = "code";
      const n = end(new RegExp("^\\s*" + s.trim().slice(0, 3) + "+\\s*$"));
      i = n < 0 ? lines.length - 1 : n;
    } else if (
      /^\s*%%/.test(s) &&
      (!s.replace(/%%.*?%%/g, "").trim() ||
        (s.match(/%%/g)?.length === 1 && end(/%%\s*$/) > 0))
    ) {
      kind = "comment";
      if (s.match(/%%/g)?.length === 1) i = end(/%%\s*$/);
    } else if (/^\s*>\s*\[!/.test(s)) {
      kind = "callout";
      while (/^\s*>(?!\s*\[!)/.test(lines[i + 1] || "")) i++;
    } else if (/^\s*>/.test(s)) {
      kind = "quote";
      while (/^\s*>(?!\s*\[!)/.test(lines[i + 1] || "")) i++;
    } else if (
      /^\s*\$\$/.test(s) &&
      (/\$\$.+\$\$\s*$/.test(s) || end(/\$\$\s*$/) > 0)
    ) {
      kind = "math";
      if (!/\$\$.+\$\$\s*$/.test(s)) i = end(/\$\$\s*$/);
    } else if (
      s.includes("|") &&
      /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")
    ) {
      kind = "table";
      while (lines[i + 1]?.includes("|")) i++;
    }
    const raw = lines.slice(start, i + 1).join("\n");
    if (raw.trim()) out.push({ from: pos, to: pos + raw.length, kind, raw });
    pos += raw.length + 1;
  }
  return out;
}
export function noteOptions(paths: string[], file: string) {
  if (!paths.length)
    return [
      { label: "No linked note", value: "", selected: true, disabled: true },
    ];
  return paths.map((value) => ({
    label: value.split("/").pop()!,
    value,
    selected: value === file,
    disabled: false,
  }));
}
export function render({ kind, raw }: Block) {
  if (kind === "comment") return "";
  if (kind === "yaml") {
    const p = properties(raw);
    const format = (value: unknown): string =>
      Array.isArray(value)
        ? value.map(format).filter(Boolean).join(", ")
        : String(value ?? "").trim();
    const label = format(p.title) || format(p.citekey);
    const rows = ["title", "tags", "citekey", "date", "aliases"]
      .map((k) => {
        const value = format(p[k]);
        return value ? "<div><b>" + k + "</b> " + esc(value) + "</div>" : "";
      })
      .join("");
    return (
      '<details class="props"><summary>Properties' +
      (label ? " · " + esc(label) : "") +
      "</summary>" +
      rows +
      "</details>"
    );
  }
  if (kind === "math")
    return (
      '<div class="formula">' + math(raw.trim().slice(2, -2), true) + "</div>"
    );
  if (kind === "callout") {
    const [head, ...body] = raw
      .split("\n")
      .map((l) => l.replace(/^\s*> ?/, ""));
    const m = /^\[!([\w-]+)(?:\|(#[\da-f]{6}))?\]([+-]?)\s*(.*)/i.exec(head);
    if (m) {
      const [, type, color, fold, title] = m;
      const tone = color || colors[type.toLowerCase()] || colors.note;
      const attrs = 'class="callout" style="--tone:' + tone + '"';
      const label = md.renderInline(title || type),
        content = md.render(body.join("\n"));
      if (!fold)
        return (
          "<div " +
          attrs +
          '><div class="callout-title">' +
          label +
          "</div>" +
          content +
          "</div>"
        );
      return (
        "<details " +
        attrs +
        (fold === "+" ? " open" : "") +
        "><summary>" +
        label +
        "</summary>" +
        content +
        "</details>"
      );
    }
  }
  if (kind === "line") {
    const indent = /^([ \t]+)(?:[-+*]|\d+[.)])\s/.exec(raw);
    if (indent) {
      const depth = indent[1].replace(/\t/g, "    ").length;
      return (
        '<div style="padding-inline-start:min(' +
        depth +
        'ch,40%)">' +
        md.render(raw.trimStart()) +
        "</div>"
      );
    }
  }
  return md.render(kind === "line" ? raw.trimStart() : raw);
}

// Only decorate unselected inline ranges on the line currently being edited.
export function inlineRanges(block: Block) {
  const spans: Block[] = [];
  for (const match of block.raw.matchAll(
    /\\.|(`+).*?\1|%%.*?%%|\$(?![\s$])(?:\\.|[^$\n\\])+?(?<!\s)\$(?!\d)/g,
  )) {
    const raw = match[0],
      from = block.from + match.index!;
    if (raw.startsWith("$") || raw.startsWith("%%"))
      spans.push({
        raw,
        from,
        to: from + raw.length,
        kind: raw[0] === "$" ? "math" : "comment",
      });
  }
  return spans;
}
