import { test, expect } from "vitest";
import { blocks, render } from "../src/editor/render";
function html(s: string) {
  return blocks(s).map(render).join("");
}
test("YAML properties", () =>
  expect(html("---\ntitle: Hello\n---")).toContain("Properties · Hello"));
test("comments, ranges and adjacent markers", () => {
  const s = "%% one %%%% two %%\n%% multi\nline %%\nhello %% hidden %% world";
  expect(html(s)).not.toMatch(/%%|hidden/);
  for (const b of blocks(s)) expect(s.slice(b.from, b.to)).toBe(b.raw);
});
test("folds, metadata, custom color, nested formatting", () => {
  const out = html("> [!quote|#ffd400]- Metadata\n> - **Title**:: $x$");
  expect(out).toContain("#ffd400");
  expect(out).toContain("<strong>Title</strong>::");
  expect(out).toContain("katex");
  expect(out).not.toContain(" open>");
  expect(html("> [!abstract]+ Text")).toContain(" open>");
});
test.each(["$$x$$", "$$\n\\mathbb{R}\n$$", "a $x$"])("math %s", (s) =>
  expect(html(s)).toContain("katex"),
);
test.each(["cost $10 or $20", "\\$x$", "`$x$`", "```\n$x$\n```"])(
  "skip %s",
  (s) => expect(html(s)).not.toContain("katex"),
);
test("images, aliases, highlights", () => {
  const out = html("![[x.png|602x400]] [[Target|Alias]] ==yes==");
  expect(out).toContain('width="602" height="400"');
  expect(out).toContain('data-wiki="Target">Alias');
  expect(out).toContain("<mark>yes</mark>");
  expect(html("![alt](a.png)")).toContain('data-asset="a.png"');
});
test("standard and alternate tasks", () => {
  const out = html(
    '- [x] done\n- [ ] todo\n- [I] info\n- ["] quote\n- [l] link',
  );
  expect(out).toContain("checked");
  expect(out.match(/checkbox/g)).toHaveLength(2);
  expect(out.match(/class="task"/g)).toHaveLength(3);
});
test("table", () =>
  expect(html("| a | b |\n| --- | --- |\n| c | d |")).toContain("<td>c</td>"));
test("unsafe HTML and links are inert", () =>
  expect(html("<script>alert(1)</script> [a](javascript:foo)")).not.toMatch(
    /<script>|href=/,
  ));
test.each([
  "file:///tmp/test",
  "zotero://select/library/items/ABC",
  "https://example.org",
])("link %s", (url) =>
  expect(html("[test](" + url + ")")).toContain('href="' + url + '"'),
);
test("alternate hex colors retain their exact values", () => {
  for (const color of [
    "#ffd400",
    "#ff6666",
    "#5fb236",
    "#2ea8e5",
    "#a28ae5",
    "#e56eee",
    "#f19837",
    "#aaaaaa",
  ])
    expect(html("> [!quote|" + color + "]")).toContain("--tone:" + color);
});
test("display matrices, accents, text and math alphabets", () => {
  const out = html(
    "$$\n\\overbrace{\\mathcal{M}} + \\mathrm{P} \\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\n$$",
  );
  expect(out).toContain("katex-display");
  expect(out).not.toContain("katex-error");
});
test("Properties skip blank strings and arrays, separating values with spaces", () => {
  const out = html(
    "---\ntitle: Paper\ndate: '  '\naliases: []\ntags: [one, two]\n---",
  );
  expect(out).toContain("one, two");
  expect(out).toContain("Properties · Paper");
  expect(out).not.toMatch(/aliases|date/);
});
test("plain quotes share one block and stop before a callout", () => {
  const text = "> one\n> two\n> [!tip] Title\n> body";
  expect(blocks(text).map((b) => b.kind)).toEqual(["quote", "callout"]);
  expect(html(text).match(/<blockquote>/g)).toHaveLength(1);
  expect(html(text)).toContain("two");
});
test.each([
  ["\t", 4],
  ["  ", 2],
])("nested list indentation %j", (indent, n) => {
  const out = html(indent + "- item");
  expect(out).toContain("min(" + n + "ch");
  expect(out).toContain("<li>item");
});
