import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { calloutMarker, taskMarker } from "../src/core/markers";
import { calloutStyle, presentation } from "../src/native/presentation";
import { expect, test, vi, afterEach } from "vitest";
import { toMarkdown } from "../src/core/markdown";

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");
const states = Array.from(' /x-><?!*"lbiSIpcfkwud');

test.each(states)(
  "export an alternate checkbox marker [%s] without changing case",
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

function decorations(view: any = { state: { selection: { from: 0, to: 0 } } }) {
  vi.stubGlobal("into", (value: object) => value);
  const w = createWindow("");
  const render = presentation(
    () => true,
    w,
    {
      node: (from: number, to: number, attrs: object) => ({ from, to, attrs }),
      widget: (pos: number, button: HTMLButtonElement) => ({ pos, button }),
    },
    view,
  );
  return (
    source: string | [string, string, ...string[]],
    kind = "blockquote",
    parent = "doc",
    marks: string[] = [],
    previous?: any,
    bodySize = 0,
  ) => {
    const [prefix, tail = "", ...styles] =
      typeof source === "string" ? [source] : source;
    const text = prefix + tail;
    const firstChild = {
      text: prefix,
      isText: true,
      marks: marks.map((name) => ({ type: { name } })),
      nodeSize: prefix.length,
      type: { name: "text", spec: {} },
    };
    const runs = [firstChild];
    if (tail)
      runs.push({
        ...firstChild,
        text: tail,
        nodeSize: tail.length,
        marks: styles.map((name) => ({ type: { name } })),
        type: { name: tail === "\n" ? "hardBreak" : "text", spec: {} },
        isText: tail !== "\n",
      });
    const p = {
      type: { name: "paragraph" },
      firstChild,
      content: { size: text.length },
      nodeSize: text.length + 2,
      childCount: runs.length,
      child: (i: number) => runs[i],
      textBetween: (from: number, to: number) => text.slice(from, to),
    };
    const node = {
      type: { name: kind },
      firstChild: p,
      nodeSize: p.nodeSize + 2 + bodySize,
      descendants: (f: Function) =>
        runs.forEach((child, i) => f(child, i ? 1 + prefix.length : 1)),
    };
    const spans: any[] = [];
    const hidden = render(
      node,
      0,
      { type: { name: parent } },
      spans,
      (from, to, attrs) => spans.push({ from, to, attrs }),
      previous,
    );
    return {
      hidden,
      spans,
      content: { size: node.nodeSize },
      nodeAt: () => node,
      button: spans.find((s) => s.button?.className === "olv-fold")?.button,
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
  for (const mark of ["link", "code", "em", "strong", "backgroundColor"]) {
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

test("anchor once outside search-splittable marker text", () => {
  const draw = decorations();
  const task = draw("[b] Read", "listItem", "bulletList"),
    quote = draw("[!info]");
  expect(
    task.spans.filter((x) => x.button?.className === "olv-task-icon"),
  ).toHaveLength(1);
  expect(
    quote.spans.filter((x) => x.button?.getAttribute("data-label") === "Info"),
  ).toHaveLength(1);
  expect(quote.spans.filter((x) => x.attrs?.["data-label"])).toHaveLength(0);
});

test("a hidden selection reopens the fold and collapsing moves it to the title without history", () => {
  const select = vi.fn();
  const tr = {
    doc: {},
    setSelection: (r: object) => {
      select(r);
      return tr;
    },
    setMeta: vi.fn(() => tr),
  };
  const selection = {
    from: 0,
    to: 0,
    constructor: Object.create({
      fromJSON: (_: object, range: object) => range,
    }),
  };
  const view = { state: { selection, tr }, dispatch: vi.fn() };
  const draw = decorations(view),
    title = "[!tip]- Title",
    end = title.length + 2;
  const first = draw(title, "blockquote", "doc", [], undefined, 16);
  expect(first.button.getAttribute("aria-expanded")).toBe("false");
  selection.from = selection.to = end;
  expect(first.hidden!()).toBe(false);
  selection.from = end + 2;
  selection.to = end + 7;
  expect(first.hidden!()).toBe(true);
  const shown = draw(title, "blockquote", "doc", [], first, 16);
  expect(shown.button.getAttribute("aria-expanded")).toBe("true");
  expect(view.dispatch).not.toHaveBeenCalled();
  shown.button.click();
  expect(select).toHaveBeenCalledWith({ type: "text", anchor: end, head: end });
  expect(tr.setMeta).toHaveBeenCalledWith("addToHistory", false);
  expect(view.dispatch).toHaveBeenCalledWith(tr);
});

test("inserting another quote at the same position cannot share live fold state", () => {
  const selection = { from: 0, to: 0 };
  const draw = decorations({ state: { selection } });
  const original = draw(
    "[!tip]- Original",
    "blockquote",
    "doc",
    [],
    undefined,
    18,
  );
  const added = draw("[!tip]- New", "blockquote", "doc", [], original, 14);
  added.button.click();
  selection.from = selection.to = 21;
  expect(original.hidden!()).toBe(true);
});

test.each([
  ["listItem", "bulletList", "[b]"],
  ["blockquote", "doc", "[!tip]"],
])(
  "a plain %s marker can use whitespace from a formatted run",
  (kind, parent, marker) => {
    const draw = decorations();
    for (const styles of [["em"], ["strong", "em"], ["code"]]) {
      const result = draw([marker, " Text", ...styles], kind, parent);
      expect(result.spans[0].attrs.class).toBe(
        kind === "listItem" ? "olv-task" : "olv-callout",
      );
      expect(result.spans[1]).toMatchObject({
        from: 2,
        to: 2 + marker.length + (kind === "blockquote" ? 1 : 0),
        attrs: { class: "olv-marker" },
      });
      expect(draw([marker, "Text", ...styles], kind, parent).spans).toEqual([]);
      expect(
        draw([marker.slice(0, -1), "] Text", ...styles], kind, parent).spans,
      ).toEqual([]);
      expect(
        draw([marker, " Text", ...styles], kind, parent, styles).spans,
      ).toEqual([]);
    }
    expect(draw([marker, "\n"], kind, parent).spans.length).toBeGreaterThan(0);
    expect(
      draw([marker, " Text", "strong"], "listItem", "orderedList").spans,
    ).toEqual([]);
  },
);

// Domino cannot paint a caret. Pin the layout contract here and use the
// native blink-cycle check in DEVELOPING.md to verify the actual pixels.
test("empty task source keeps a normal-height native caret at the body edge", () => {
  const css = readFileSync("addon/chrome/content/native.css", "utf8");
  const rule = /\.olv-task > p:first-child \.olv-marker\s*\{([^}]*)\}/.exec(
    css,
  )?.[1];
  // Composition can temporarily retain a marker span in a plain row.
  expect(css).not.toMatch(/\.primary-editor \.olv-marker\s*\{/);
  expect(rule).toContain("font-size: inherit");
  expect(rule).toContain("inline-size: 0");
  expect(rule).toContain("display: inline-flex");
  expect(rule).toContain("justify-content: flex-end");
  expect(rule).toContain("white-space: pre");
  expect(rule).toContain("caret-color: var(--olv-accent)");
});
test("both wiki delimiters keep a native caret and visible IME preedit", () => {
  const css = readFileSync("addon/chrome/content/native.css", "utf8");
  const selector =
    ":where(.primary-editor .olv-wiki) + .olv-syntax[data-start]";
  expect(css).toContain(
    ":where(.primary-editor) .olv-open[data-start],\n" + selector,
  );
  const rule = css.split(selector)[1]?.split("}")[0] ?? "";
  expect(rule).toContain("font-size: inherit");
  expect(rule).toContain("font-family: olv-bracket, system-ui");
  expect(rule).not.toMatch(/display:|color:|inline-size:/);
  const face =
    css
      .split("@font-face {")
      .find((block) =>
        block.split("}")[0].includes("font-family: olv-bracket;"),
      )
      ?.split("}")[0] ?? "";
  expect(face).toContain("unicode-range: U+005B, U+005D;");
  expect(face).toContain("size-adjust: 0%;");
  expect(face).not.toContain("url(");
});

test.each(states)(
  "empty task [%s] uses only its real text and icon",
  (state) => {
    const draw = decorations();
    for (const tail of ["", " "]) {
      const text = "[" + state + "]" + tail;
      const { spans, nodeAt } = draw(text, "listItem", "bulletList");
      expect(spans[1]).toMatchObject({
        from: 2,
        to: 2 + text.length,
        attrs: { class: "olv-marker" },
      });
      expect(
        spans.filter((s) => s.button).map((s) => s.button.className),
      ).toEqual(["olv-task-icon"]);
      expect(nodeAt().firstChild.firstChild.text).toBe(text);
      expect(toMarkdown("<ul><li>" + text + "</li></ul>")).toBe(
        "-   [" + state + "]",
      );
    }
  },
);

test("raw callout math and cleared titles use the native full-height caret rule", () => {
  const css = readFileSync("addon/chrome/content/native.css", "utf8");
  const group = css
    .split("display: inline-flex;")
    .find((_, i, a) => a[i + 1]?.trimStart().startsWith("inline-size: 0;"));
  expect(group?.slice(group.lastIndexOf("}"))).toContain(
    ".olv-title .olv-marker",
  );
  expect(group?.slice(group.lastIndexOf("}"))).toContain(".olv-math-syntax");
  const text = "[!tip] $h_{seg}$";
  const { spans } = decorations()(text);
  expect(
    spans.find((x) => x.to === text.length + 2 && x.from === text.length + 1)
      ?.attrs.class,
  ).toContain("olv-math-syntax");
});

test("the empty title label follows its real source to keep a range deletion collapsed", () => {
  const text = "[!tip]- ";
  const { spans } = decorations()(text);
  expect(spans.find((s) => s.button?.className === "olv-label")?.pos).toBe(
    2 + text.length,
  );
});

test("raw math source offsets distinguish composition runs without restyling wiki syntax", () => {
  const text = "[!info] $f$ and $h_{seg}$";
  const { spans } = decorations()(text);
  const runs = spans.filter((s) => s.attrs?.class === "olv-math-syntax");
  expect(runs.map((r) => text.slice(r.from - 2, r.to - 2))).toEqual([
    "$",
    "$",
    "$",
    "_{",
    "}",
    "$",
  ]);
  for (const run of runs)
    expect(run.attrs["data-olv-offset"]).toBe(String(run.from));
});

test("callout controls share a first-line hit area and centered hover and focus treatments", () => {
  const css = readFileSync("addon/chrome/content/native.css", "utf8");
  const shared =
    /\.primary-editor :is\(\.olv-type, \.olv-fold\)\s*\{([^}]*)\}/.exec(
      css,
    )?.[1];
  expect(shared).toContain("align-items: center");
  expect(shared).toContain("justify-content: center");
  expect(shared).toContain("width: 1.7em");
  expect(shared).toContain("height: 1.7em");
  expect(css).toContain('.olv-fold[aria-expanded="false"]::before');
  expect(css).toContain(
    ":is(.olv-type, .olv-fold):is(:hover, :focus-visible)::after",
  );
  expect(css).toContain(":is(.olv-type, .olv-fold):focus-visible::after");
});
