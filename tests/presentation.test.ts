import { createRequire } from "node:module";
import { calloutMarker, taskMarker } from "../src/core/markers";
import { calloutStyle, presentation } from "../src/native/presentation";
import { expect, test, vi, afterEach } from "vitest";
import { toMarkdown } from "../src/core/markdown";

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");
const states = Array.from(' /x-><?!*"lbiSIpcfkwud');

test.each(states)(
  "export a Minimal marker [%s] without changing case",
  (state) => {
    const row = "[" + state + "] Read <strong>this</strong>";
    for (const html of [row, "<p>" + row + "</p>"])
      expect(
        toMarkdown("<ul><li>" + html + "</li></ul>").replace(/^- +/, ""),
      ).toBe("[" + state + "] Read **this**");
  },
);

test("nested folded callout export keeps numbered lists, aliases, code and math", () => {
  const md = toMarkdown(
    '<blockquote><p>[!tldr]- Title <em>One</em></p><ol start="3"><li><p>First <span class="math">$x_i$</span></p><ul><li>[I] [[Note|Idea]]</li></ul></li><li>Next <code>[b]</code></li></ol><blockquote><p>[!faq]+ Why?</p><p>$h_{seg}$ <a href="https://example.org">Read</a></p></blockquote></blockquote>',
  );
  expect(md).toMatch(/^> \[!tldr\]- Title [*_]One[*_]/);
  expect(md).toMatch(/^> 3\. +First \$x_i\$$/m);
  expect(md).toMatch(/^> {5,}- +\[I\] \[\[Note\|Idea\]\]$/m);
  expect(md).toMatch(/^> 4\. +Next `\[b\]`$/m);
  expect(md).toContain("> > [!faq]+ Why?");
  expect(md).toContain("> > $h_{seg}$ [Read](https://example.org)");
});

test("leave unrelated markers, escapes and links alone", () => {
  expect(toMarkdown("<p>[b] standalone</p>")).toBe("\\[b\\] standalone");
  expect(toMarkdown("<ul><li>[b]ody</li><li>[z] unknown</li></ul>")).toContain(
    "\\[b\\]ody",
  );
  expect(
    toMarkdown("<blockquote><p>First</p><p>[!note] Later</p></blockquote>"),
  ).toContain("\\[!note\\] Later");
  expect(
    toMarkdown('<ul><li><a href="https://example.org">[b]</a> test</li></ul>'),
  ).toContain("(https://example.org)");
});

test.each([
  ["abstract", "summary tldr"],
  ["tip", "hint important"],
  ["success", "check done"],
  ["question", "help faq"],
  ["warning", "caution attention"],
  ["failure", "fail missing"],
  ["danger", "error"],
  ["quote", "cite"],
])("callout aliases of %s use the same icon and color", (base, names) => {
  for (const alias of names.split(" ")) {
    expect(calloutStyle(alias.toUpperCase())).toEqual(calloutStyle(base));
    expect(
      toMarkdown("<blockquote><p>[!" + alias + "]- Title</p></blockquote>"),
    ).toBe("> [!" + alias + "]- Title");
  }
});
test("standard callouts, optional folds, fallback and invalid markers", () => {
  const names =
    "note abstract info todo tip success question warning failure danger bug example quote".split(
      " ",
    );
  expect(new Set(names.map((type) => calloutStyle(type)[0])).size).toBe(
    names.length,
  );
  expect(calloutStyle("tldr")).toEqual(["abstract", "teal"]);
  expect(calloutStyle("constructor")).toEqual(calloutStyle("note"));
  for (const sign of ["", "+", "-"]) {
    expect(calloutMarker("[!FAQ]" + sign + " Title")?.slice(1)).toEqual([
      "FAQ",
      sign,
    ]);
  }
  expect(calloutMarker("[!]")).toBeNull();
  expect(taskMarker("[!]")?.[1]).toBe("!");
  for (const source of [
    "text [!tip]",

    "[!tip](url)",
    "[!note]-- text",
    "[b]ody",
    "[z] Unknown",
    "[a]",
  ]) {
    expect(calloutMarker(source)).toBeNull();
    expect(taskMarker(source)).toBeNull();
  }
});

function decorations() {
  vi.stubGlobal("into", (value: object) => value);
  const w = createWindow("");
  const render = presentation(() => true, w, {
    node: (from: number, to: number, attrs: object) => ({ from, to, attrs }),
    widget: (pos: number, button: HTMLButtonElement) => ({ pos, button }),
  });
  return (
    text: string,
    kind = "blockquote",
    parent = "doc",
    marks: string[] = [],
    previous?: any,
  ) => {
    const firstChild = {
      text,
      isText: true,
      marks: marks.map((name) => ({ type: { name } })),
      nodeSize: text.length,
      type: { name: "text", spec: {} },
    };
    const p = {
      type: { name: "paragraph" },
      firstChild,
      content: { size: text.length },
      nodeSize: text.length + 2,
      childCount: 1,
      child: () => firstChild,
      textBetween: () => text,
    };
    const node = {
      type: { name: kind },
      firstChild: p,
      nodeSize: p.nodeSize + 2,
      descendants: (f: Function) => f(firstChild, 1),
    };
    const spans: any[] = [];
    render(
      node,
      0,
      { type: { name: parent } },
      spans,
      (from, to, attrs) => spans.push({ from, to, attrs }),
      previous,
    );
    return {
      spans,
      content: { size: node.nodeSize },
      nodeAt: () => node,
      button: spans.find((s) => s.button)?.button,
    };
  };
}
afterEach(() => vi.unstubAllGlobals());

test("only bullet items render task icons, and only a leading unprotected marker counts", () => {
  const draw = decorations();
  for (const state of states) {
    const text = "[" + state + "] Example";
    const { spans } = draw(text, "listItem", "bulletList");
    expect(spans[0].attrs.class).toBe("olv-task");
    expect(spans[1]).toMatchObject({ from: 2, to: 6 });
    expect(draw(text, "listItem", "orderedList").spans).toEqual([]);
  }
  for (const [state, icon] of [
    ["i", "info"],
    ["I", "idea"],
    ["b", "bookmark"],
  ]) {
    expect(
      draw("[" + state + "] Note", "listItem", "bulletList").spans[0].attrs[
        "data-olv-icon"
      ],
    ).toBe(icon);
  }
  for (const mark of ["link", "code"]) {
    expect(draw("[b] Value", "listItem", "bulletList", [mark]).spans).toEqual(
      [],
    );
    expect(draw("[!tip] Value", "blockquote", "doc", [mark]).spans).toEqual([]);
  }
});

test("a fold survives title edits and uses the new default when the sign changes", () => {
  const draw = decorations();
  const closed = draw("[!tldr]- Title");
  expect(closed.button.getAttribute("aria-expanded")).toBe("false");
  closed.button.click();
  expect(closed.button.getAttribute("aria-expanded")).toBe("true");
  const updated = draw(
    "[!tldr]- Title edited",
    "blockquote",
    "doc",
    [],
    closed,
  );
  expect(updated.button.getAttribute("aria-expanded")).toBe("true");
  updated.button.click();
  expect(
    draw(
      "[!tldr]+ Title edited",
      "blockquote",
      "doc",
      [],
      updated,
    ).button.getAttribute("aria-expanded"),
  ).toBe("true");
  expect(draw("[!note]").button).toBeUndefined();
});

test("simple source preview excludes code, wikilinks, escapes and complex math", () => {
  const text = "[!tip] $h_{seg}$ and $f$ `$c$` [[Text|$x$]] \\$5 and $x+y$";
  const { spans } = decorations()(text);
  expect(
    spans
      .filter((s) => s.attrs?.class === "olv-symbol")
      .map((s) => text.slice(s.from - 2, s.to - 2)),
  ).toEqual(["h_{seg}", "f"]);
  expect(
    spans
      .filter((s) => s.attrs?.class === "olv-subscript")
      .map((s) => text.slice(s.from - 2, s.to - 2)),
  ).toEqual(["seg"]);
});
