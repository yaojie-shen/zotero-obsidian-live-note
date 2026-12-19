import { render } from "../src/core/template";
import { expect, test } from "vitest";
import { settings } from "../src/core/locator";
import { toMarkdown } from "../src/core/markdown";
import {
  catalog,
  record,
  choose,
  safePath,
  suggest,
} from "../src/native/catalog";
import { plan, region } from "../src/native/export";
import {
  snippets,
  fallback,
  expansion,
  fraction,
  fill,
  identityMatrix,
} from "../src/native/latex";
const cfg = settings((k) => (k === "mdbc.sourcedir" ? "/v" : undefined));
const entry = (name: string, body = "") =>
  record(cfg, "/v/" + name + ".md", body);
const ref = (lib = "library", key = "ABCD1234") =>
  "[Open in Zotero](zotero://select/" + lib + "/items/" + key + ")";
const identity = "library/ABCD1234";
test("qualified Open links win over citekey matches", () => {
  const a = entry("@new", ref()),
    b = entry("@old", ref("groups/45"));
  expect(choose([b, a], identity, "old").path).toBe(a.path);
  expect(choose([b, a], "groups/45/ABCD1234", "new").path).toBe(b.path);
  expect(choose([entry("@old")], identity, "old").fallback).toBe(true);
});
test("ambiguity, malformed or conflicting identity never fall back", () => {
  for (const group of [
    [entry("@a", ref()), entry("@b", ref())],
    [entry("@k", ref() + ref())],
    [entry("@k", ref("groups/12"))],
    [entry("@k", ref("library", "BAD"))],
    [entry("@k", ref("library", "ABCD3456"))],
    [entry("@k"), entry("folder/@k")],
    [entry("@k", "---\ncitekey: x\n---")],
    [],
  ])
    expect(() => choose(group, identity, "k")).toThrow();
});
test("paths stay below root, outside hidden folders and symlinks", () => {
  for (const file of [
    "/v/../p",
    "/v2/x",
    "/v/.git/file",
    "/v/.trash/a",
    "/v/link/out",
    "/v/./x",
    "/v/trash/y",
  ])
    expect(() => safePath("/v", file, (p) => p === "/v/link")).toThrow();
});
test("search supports Chinese, aliases, paths, paper metadata and ambiguous names", () => {
  const rows = [
    entry("a/重复", "---\naliases: [双链]\n---"),
    entry("b/重复"),
    entry("Example"),
    entry(
      "box/@paper",
      "---\ntitle: Title\ncolor: FINDME\nauthor: Jane\ncitekey: paper\n---\n" +
        ref(),
    ),
  ];
  expect(suggest(rows, "双链", false)[0].value).toBe("[[a/重复|双链]]");
  expect(suggest(rows, "b/", false)[0].value).toBe("[[b/重复]]");
  expect(suggest(rows, "example", false)[0].value).toBe("[[Example]]");
  for (const q of ["title", "findme", "Jane", "paper"])
    expect(suggest(rows, q, true)[0].value).toBe("[[@paper]]");
  expect(suggest([...rows, entry("@paper")], "paper", true)).toEqual([]);
});
const prefix = "\ufefftitle\r\n%% begin overview %%$&  \n%% end overview %%",
  suffix = "%% begin questions %%\nPRIVATE  \r\n%% end questions %%\nfooter";
const doc = (s: string) => prefix + s + suffix;
const base = { hash: "abc", children: ["a", "b"] };
test("strict splice preserves BOM, mixed newlines, literal dollars and footer", () => {
  expect(
    plan(
      doc("\r\nbefore\r\n"),
      doc("\n$1\nafter\n"),
      "abc",
      base,
      ["a", "b"],
      true,
    ),
  ).toBe(doc("\r\n$1\r\nafter\r\n"));
  expect(
    plan(doc("same"), doc("\n\nsame\n"), "", undefined, ["a"], false),
  ).toBe(doc("same"));
});
test("only matching names in the same order can identify the generated area", () => {
  for (const changed of [
    suffix + "new" + prefix,
    doc("new").replaceAll("overview", "other"),
    doc("new").replaceAll("questions", "Questions"),
  ]) {
    expect(() =>
      plan(doc("old"), changed, "abc", base, base.children, true),
    ).toThrow(/marker/);
  }
});
test("no unverified, erased, read-only or externally edited imports", () => {
  for (const [hash, old, keys, write] of [
    ["abc", undefined, ["a"], true],
    ["abc", base, ["a"], true],
    ["def", base, ["a", "b"], true],
    ["abc", base, ["a", "b"], false],
    ["abc", base, [], true],
  ] as const)
    expect(() =>
      plan(doc("old"), doc("new"), hash, old, [...keys], write),
    ).toThrow();
  expect(() =>
    plan(doc("old"), doc(""), "abc", base, base.children, true),
  ).toThrow();
  for (const s of [
    prefix,
    suffix,
    "```md\n" + doc("new") + "\n```",
    "<pre>" + doc("new") + "</pre>",
    doc("new").replace("end overview", "end Overview"),
    doc(prefix),
    doc("%% begin x %%%% end x %%"),
    doc("%% end overview %%"),
  ])
    expect(() => region(s)).toThrow();
});
test("native links, inline math and display source survive Markdown conversion", () => {
  expect(
    toMarkdown(
      '<p>[[@some_key]] [[a/b|双链]] <span class="math">$x_i$</span> <code>a_b</code></p><pre class="math">$$x_i\ny$$</pre>',
    ),
  ).toBe("[[@some_key]] [[a/b|双链]] $x_i$ `a_b`\n\n$$\nx_i\ny\n$$");
});
test("snippet modes, capture variables and no executable replacements", () => {
  const s = snippets(
    String.raw`[
 {trigger: "(${"${GREEK}"})", replacement: "\\[[0]]", options: "rmA"},
 {trigger: "oops", replacement: ()=>{throw Error()}, options:"tA"},
 {trigger: /(.+)+/, replacement:"bad", options:"rmA"}
 ]`,
    JSON.stringify({ "${GREEK}": "alpha|beta" }),
  );
  expect(s.rules).toHaveLength(1);
  expect(expansion(s.rules, "alpha", "M")?.text).toBe("\\alpha");
  expect(expansion(fallback.rules, "mk", "t")?.text).toBe("$$");
  expect(expansion(fallback.rules, "@a", "t")).toBeUndefined();
  expect(expansion(fallback.rules, "@a", "n")?.text).toBe("\\alpha");
});
test("placeholders, fractions, visual replacements and matrix generation", () => {
  expect(fill("${0:x} + $1", []).stops.map((s) => s.start)).toEqual([0, 4]);
  expect(fill("(${VISUAL})", [], "x+y").text).toBe("(x+y)");
  expect(fraction("a+(x+y)")?.text).toBe("\\frac{x+y}{}");
  expect(fraction("x^{a")).toBeUndefined();
  expect(identityMatrix(2)).toContain("1 & 0 \\\\\n0 & 1");
});

test("MarkDB custom item keys respect library and conflicting links", () => {
  const config = settings(
    (k) =>
      (
        ({
          "mdbc.sourcedir": "/v",
          "mdbc.matchstrategy": "zotitemkey",
          "mdbc.filefilterstrategy": "customfileregexp",
          "mdbc.filepattern": "^Paper.*\\.md$",
          "mdbc.zotkeyregexp": "identifier: ([A-Z0-9]+)",
        }) as Record<string, string>
      )[k],
  );
  const match = record(config, "/v/Paper.md", "identifier: ABCD1234");
  expect(choose([match], identity, "").path).toBe(match.path);
  expect(() => choose([match], "groups/123/ABCD1234", "")).toThrow();
  expect(() =>
    choose(
      [
        record(
          config,
          match.path,
          ref("groups/123") + "\nidentifier: ABCD1234",
        ),
      ],
      identity,
      "",
    ),
  ).toThrow();
});

test("search reuses the cache, while writes detect new duplicates and skip hidden paths", async () => {
  const paths = ["/v/@paper.md", "/v/.git", "/v/.trash", "/v/link"];
  const reads: string[] = [];
  const z = {
    Prefs: { get: (k: string) => (k === "mdbc.sourcedir" ? "/v" : undefined) },
    File: {
      pathToFile: (p: string) => ({ isSymlink: () => p.endsWith("/link") }),
    },
  };
  const files = catalog(z, {
    getChildren: async () => paths,
    stat: async () => ({ lastModified: 10, type: "regular", size: 1 }),
    readUTF8: async (p) => {
      reads.push(p);
      return ref();
    },
  });
  expect((await files.entries()).length).toBe(1);
  await files.entries();
  expect(reads).toEqual(["/v/@paper.md"]);
  paths.push("/v/@copy.md");
  await expect(files.match(cfg, identity, "paper")).rejects.toThrow(
    /multiple/i,
  );
});

test("a personal link cannot authorize export and a malformed URI cannot use a filename fallback", () => {
  for (const body of [
    doc("") + ref(),
    "[Library](zotero://select/groups/812/items/ABCD1234)",
    ref().replace("in Zotero", "in   Zotero"),
  ])
    expect(() => choose([entry("@key", body)], identity, "key")).toThrow();
});

test("recognizes the identity shortcut without evaluating callbacks", () => {
  const suite = snippets(String.raw`[
 {trigger: "pmat", replacement: "\\begin{pmatrix}$0\\end{pmatrix}", options: "MA"},
 {trigger: /iden(\d)/, replacement: (match)=>{throw Error("no callbacks")}, options: "mA"},
 ]`);
  expect(suite.total).toBe(2);
  expect(suite.rules).toHaveLength(1);
  expect(suite.identity).toBe(true);
  expect(expansion(suite.rules, "pmat", "M")?.text).toContain(
    "\\begin{pmatrix}",
  );
  expect(expansion(suite.rules, "pmat", "n")).toBeUndefined();
  expect(expansion(fallback.rules, "dm", "t")?.text).toBe("$$\n\n$$");
});

test("link destinations are checked again without rereading note bodies", async () => {
  const paths = ["/v/Example.md"];
  const z = {
    Prefs: { get: (k: string) => (k === "mdbc.sourcedir" ? "/v" : undefined) },
    File: { pathToFile: () => ({ isSymlink: () => false }) },
  };
  let reads = 0;
  const files = catalog(z, {
    getChildren: async () => paths,
    stat: async () => ({ type: "regular", lastModified: 1, size: 1 }),
    readUTF8: async () => {
      reads++;
      return "";
    },
  });
  expect((await files.entries()).length).toBe(1);
  paths.push("/v/folder/Example.md");
  expect((await files.references()).length).toBe(2);
  expect(reads).toBe(1);
});

test("the template renderer keeps child tracking separate from the formatted text", () => {
  const data = {
    notes: [
      { id: 1, tags: [], note: "  One  \n\n" },
      { id: 2, tags: [{ tag: "Orange" }], note: "Omitted\n\n" },
      { id: 3, tags: [], note: "  Two \n\n" },
    ],
  };
  const source = `{% for child in notes -%}
{% if not (child.tags | filterby("tag", "contains", "ora") | length) %}
> {{child.note | trim | upper}}${"  "}
{% endif %}
{%- endfor %}`;
  const plain = render(JSON.stringify({ data, source }));
  expect(plain).toEqual("\n> ONE  \n\n> TWO  \n");
  expect(
    JSON.parse(
      render(JSON.stringify({ data, source, participation: "verify" })),
    ),
  ).toEqual({ rendered: plain, ids: [1, 3] });
});

test("only visible metadata links participate in matching", () => {
  const body = [
    "  ~~~~example",
    ref("groups/15"),
    "~~~",
    ref("groups/16"),
    "~~~~",
    ref(),
  ].join("\r\n");
  expect(choose([entry("@new", body)], identity, "old").path).toBe(
    "/v/@new.md",
  );
  for (const keywords of ["[k]", "[k, other]", "[other, k]"])
    expect(() =>
      choose(
        [entry("@k", "---\ncitekey: " + keywords + "\n---")],
        identity,
        "k",
      ),
    ).toThrow();
});

test.each([
  ["~~~", "> ~~~", "~~~"],
  ["```md", "> ```", "```"],
  ["> ~~~", "> > ~~~", "> ~~~"],
  ["- ~~~", "  > ~~~", "  ~~~"],
])(
  "a %s fence keeps sample links inside their own container",
  (open, pseudo, close) => {
    const text = [
      open,
      pseudo,
      close.slice(0, -3) + ref("groups/7"),
      close,
      ref(),
    ].join("\n");
    expect(choose([entry("@new", text)], identity, "old").path).toBe(
      "/v/@new.md",
    );
  },
);
test.each(["`", "``", "```", "````"])(
  "ignore an inline example inside %s while preserving a real link",
  (ticks) => {
    const text = ticks + ref("groups/7") + ticks + "\n" + ref();
    expect(choose([entry("@new", text)], identity, "old").path).toBe(
      "/v/@new.md",
    );
  },
);
test("a surviving suffix on a redacted body is not evidence of participation", () => {
  const source = String.raw`{% for n in notes %}{{n.note | replace(r/STARTCUT[\s\S]*?ENDCUT/g,"") | trim}}{% endfor %}`;
  const data = {
    notes: [
      { id: 1, note: "One" },
      { id: 2, note: "STARTCUT concealed ENDCUT\n\n" },
    ],
  };
  expect(render(JSON.stringify({ source, data }))).toBe("One");
  expect(
    render(JSON.stringify({ source, data, participation: "verify" })),
  ).toBe("null");
});

test("an equal area cannot reassign keys in the automatic plan", () => {
  const earlier = { ...base, template: "earlier" };
  expect(() =>
    plan(doc("same"), doc("same"), "abc", earlier, ["a", "c"], false),
  ).toThrow(/child/i);
  expect(() =>
    plan(doc("same"), doc("same"), "abc", earlier, ["b"], true),
  ).toThrow(/child/i);
  expect(plan(doc("same"), doc("same"), "abc", base, ["a"], false)).toBe(
    doc("same"),
  );
  expect(() =>
    plan(doc("same"), doc("same"), "changed", base, ["a"], false),
  ).toThrow();
});
test("leaving a quote ends its fence without hiding the next qualified link", () => {
  const body = ["> ~~~", "> " + ref(), ref("groups/7")].join("\n");
  expect(() => choose([entry("@old", body)], identity, "old")).toThrow();
  expect(
    choose([entry("@old", body)], "groups/7/ABCD1234", "old").fallback,
  ).toBe(false);
});

test("a nested list and quote fence cannot qualify an example link", () => {
  const text = [
    "- > ~~~",
    "  > > ~~~",
    "  > " + ref("groups/7"),
    "  > ~~~",
    ref(),
  ].join("\n");
  expect(choose([entry("@new", text)], identity, "old").path).toBe(
    "/v/@new.md",
  );
});

test.each([
  ["- Example\n\n", "    ", "    ", ""],
  ["1. Item\n\n", "      ", "   ", ""],
  ["- Item\n  - Nested\n\n", "       ", "     ", ""],
  ["> - Item\n>\n", ">     ", ">    ", "> "],
  ["- Item\n\n", "  ", "    ", ""],
  ["- Item\n\n", "\t", "\t", ""],
])(
  "list continuation %j uses relative fence indentation (%j, %j)",
  (lead, start, end, prefix) => {
    const example =
      lead +
      start +
      "~~~md\n" +
      start +
      ref() +
      "\n" +
      end +
      "~~~\n" +
      prefix +
      "\n> [!info] Item\n> " +
      ref("groups/7");
    const item = entry("@old", example);
    expect(item.links).toEqual(["groups/7/ABCD1234"]);
    expect(() => choose([item], identity, "old")).toThrow();
    expect(choose([item], "groups/7/ABCD1234", "old").fallback).toBe(false);
  },
);

test.each(["* * *", "- - -", "_  _ _", "  *  *   *   * ", "*\t*\t*"])(
  "thematic break %j cannot create list parents",
  (line) => {
    for (const prefix of ["", "> ", "> > "]) {
      const header =
        prefix +
        line +
        "\n" +
        prefix.trimEnd() +
        "\n" +
        prefix +
        "    " +
        ref() +
        "\n\n" +
        ref("groups/7");
      expect(entry("@sample", header).links).toEqual(["groups/7/ABCD1234"]);
    }
  },
);
test("a fence swallowing the automatic boundary cannot enable filename fallback", () => {
  const text = [
    "Header - Example",
    "",
    "  ~~~md",
    "  Code",
    "    ~~~",
    "",
    "> [!info] Reference",
    "> " + ref("groups/7"),
    doc("Initial"),
  ].join("\n");
  expect(() => choose([entry("@old", text)], identity, "old")).toThrow();
});

test("structured metadata survives code examples in independent containers", () => {
  for (const quote of ["", "> ", "> > "])
    for (const eol of ["\n", "\r\n"])
      for (const example of [
        ["Heading", "-", "  ~~~md", ref("groups/7"), "  ~~~"],
        ["Part", "2) Detail", "", "    " + ref("groups/7")],
        ["- Source", "", "      " + ref("groups/7")],
        ["# Heading", "", "\t    " + ref("groups/7")],
        ["* * *", "", "    " + ref("groups/7")],
        ["See `source", ref("groups/7") + "`"],
      ]) {
        const lines = [...example, "", "[!info] Reference", "    " + ref()];
        const text = lines.map((line) => quote + line).join(eol);
        const item = entry("@new", text);
        expect(item.links, text).toEqual([identity]);
        expect(choose([entry("@old"), item], identity, "old").path).toBe(
          item.path,
        );
      }
});
test("frontmatter aliases and protected links never supply identity", () => {
  const body =
    "\ufeff---\r\naliases: ['" + ref("groups/7") + "']\r\n---\r\n" + ref();
  const real = entry("@new", body);
  expect(real.aliases).toEqual([ref("groups/7")]);
  expect(choose([real], identity, "old").path).toBe(real.path);
  for (const name of ["overview", "questions", "other"]) {
    const other = entry(
      "@old",
      "%% begin " + name + " %%" + ref() + "%% end " + name + " %%",
    );
    expect(other.links).toEqual([]);
    expect(() => choose([other], identity, "old")).toThrow();
  }
});
test("only actual, unambiguous metadata links qualify", () => {
  for (const text of [
    "!" + ref(),
    "\\" + ref(),
    "<!-- " + ref() + " -->",
    "Sample <code>" + ref() + "</code>",
    "<pre>\n" + ref() + "\n</pre>",
    "---\ntitle: '" + ref() + "'\n---\n",
    ref().replace("Open in Zotero", "Alias"),
    "[Open in Zotero][source]\n\n[source]: zotero://select/library/items/ABCD1234",
  ])
    expect(entry("@example", text).links, text).toEqual([]);
  const conflict = entry(
    "@old",
    ref() + "\n" + ref("groups/7").replace("Open in Zotero", "Alias"),
  );
  expect(() => choose([conflict], identity, "old")).toThrow();
  expect(() =>
    choose(
      [entry("@old"), entry("@deep", "> ".repeat(120) + ref())],
      identity,
      "old",
    ),
  ).toThrow();
});

test("a tab is relative to the quote column", () => {
  const item = entry("@new", "> # Heading\n>\n> \t" + ref());
  expect(choose([entry("@old"), item], identity, "old").path).toBe(item.path);
});
test("a sample of the target alone cannot validate its own filename", () => {
  const item = entry(
    "@old",
    "Heading\n-\n  ~~~md\n" + ref() + "\n  ~~~\n" + doc("Initial"),
  );
  expect(item.links).toEqual([]);
  expect(() => choose([item], identity, "old")).toThrow();
});

test("MarkDB cannot match syntax synthesized by tokenization", () => {
  const options = { ...cfg, strategy: "zotitemkey" };
  const alias = ref().replace("Open in Zotero", "Source");
  const item = (text: string, zot = options.zot) =>
    record({ ...options, zot }, "/v/@item.md", text);
  expect(choose([item(alias)], identity, "").path).toBe("/v/@item.md");
  for (const candidate of [
    item("[Source][id]\n\n[id]: zotero://select/library/items/ABCD1234"),
    item(alias.replace(")", ' "title")')),
    item("> identifier: ABCD1234", /^identifier: (\w+)/gi),
    item("identifier: ABCD&#49;234", /identifier: (\w+)/gi),
  ])
    expect(() => choose([candidate], identity, "")).toThrow(/library/);
});
test("an unresolved reference destination cannot grant filename fallback", () => {
  const unused = entry(
    "@old",
    "[source]: zotero://select/groups/7/items/ABCD1234",
  );
  expect(() => choose([unused], identity, "old")).toThrow(/library/);
});

test("HTML is veto evidence only, and code cannot supply a configured key", () => {
  const anchor = '<a href="zotero://select/library/items/ABCD1234">Source</a>';
  const real = entry("@old");
  for (const text of [
    anchor,
    "<!-- note --> " + anchor,
    "<div>\n" + anchor + "\n</div>",
    "> " + anchor,
  ]) {
    const other = entry("@new", text);
    expect(other.links).toEqual([]);
    expect(() => choose([real, other], identity, "old")).toThrow(/library/);
  }
  const config = {
    ...cfg,
    strategy: "zotitemkey",
    zot: /## Item ID: ([A-Z0-9]+)/gi,
  };
  for (const wrap of [
    "`SAMPLE`",
    "~~~\nSAMPLE\n~~~",
    "    SAMPLE",
    "<code>SAMPLE</code>",
  ]) {
    const example = entry("@new", wrap.replace("SAMPLE", anchor));
    expect(choose([real, example], identity, "old").path).toBe(real.path);
    const note = record(
      config,
      "/v/@new.md",
      wrap.replace("SAMPLE", "## Item ID: ABCD1234"),
    );
    expect(note.legacy).toEqual([]);
    expect(() => choose([note], identity, "old")).toThrow();
  }
});

const itemConfig = {
  ...cfg,
  strategy: "zotitemkey",
  zot: /identifier: ["']?([A-Z0-9]+)/gi,
};
const configured = (text: string, name = "@item") =>
  record(itemConfig, "/v/" + name + ".md", text);
const yaml = (fields: string) => "---\n" + fields + "\n---\n";

test("only a literal configured scalar can identify an item in YAML", () => {
  for (const value of ["ABCD1234", "'ABCD1234'", '"ABCD1234"']) {
    const body = yaml("identifier: " + value + " # field");
    for (const text of [body, "\ufeff" + body.replaceAll("\n", "\r\n")]) {
      const note = configured(text);
      expect(choose([note], identity, "")).toEqual({
        path: note.path,
        fallback: false,
      });
      expect(() => choose([note], "groups/7/ABCD1234", "")).toThrow(/library/);
    }
  }
  for (const fields of [
    "# identifier: ABCD1234",
    "aliases: ['identifier: ABCD1234']",
    "title: 'identifier: ABCD1234'",
    "title: |\n  identifier: ABCD1234",
  ]) {
    const example = configured(yaml(fields));
    expect(example.legacy).toEqual([]);
    expect(choose([entry("@old"), example], identity, "old").path).toBe(
      "/v/@old.md",
    );
  }
});

test("each definition supplies its own veto, independent of label resolution", () => {
  const uri = "zotero://select/library/items/ABCD1234";
  for (const text of [
    "[src]: https://example.org\n[SRC]: <" + uri + ">",
    "> [a b]: /url\n> [A   B]:\n>   " + uri.replace(":", "&#58;"),
    "[src]: /first\n[src]: /second\n[src]: " + uri,
    yaml("source: '" + uri + "'"),
  ]) {
    const other = entry("@other", text);
    expect(other.links).toEqual([]);
    for (const notes of [[other], [entry("@old"), other]])
      expect(() => choose(notes, identity, "old")).toThrow(/library/);
  }
  for (const text of [
    "[src]: /first\n[src]: /second",
    "~~~\n[src]: /first\n[src]: " + uri + "\n~~~",
    "    [src]: " + uri,
    "%% begin questions %%\n\n[src]: " + uri,
  ])
    expect(
      choose([entry("@old"), entry("@example", text)], identity, "old").path,
    ).toBe("/v/@old.md");
});

test("configured keys and selection destinations cannot mask one another", () => {
  const wrong = "identifier: EFGH5678";
  for (const text of [
    yaml(wrong) + ref(),
    ref() + "\n" + wrong,
    yaml(wrong) + "identifier: ABCD1234",
    yaml("identifier: ABCD1234") + ref("groups/7", "EFGH5678"),
    "identifier: ABCD1234\nzotero://select/library/items/EFGH5678",
    "identifier: ABCD1234\n\n[src]: zotero://select/library/items/EFGH5678",
  ]) {
    const mixed = configured(text);
    expect(() => choose([mixed], identity, ""), text).toThrow(/library/);
    expect(
      () =>
        choose(
          [mixed, entry("@old")],
          text.includes("groups/7") ? "groups/7/EFGH5678" : "library/EFGH5678",
          "old",
        ),
      text,
    ).toThrow();
  }
  for (const lib of ["library", "groups/7"]) {
    const real = configured(
      yaml("identifier: ABCD1234") + "> [!info]\n> " + ref(lib),
    );
    expect(choose([real, entry("@old")], lib + "/ABCD1234", "old").path).toBe(
      real.path,
    );
  }
});

test("a pattern cannot detach a qualified key from its library", () => {
  const options = { ...cfg, strategy: "zotitemkey" };
  const group = record(
    options,
    "/v/@team.md",
    "> [!info] `Example`\n> " + ref("groups/7"),
  );
  const personal = record(
    options,
    "/v/@old.md",
    yaml("source: zotero://select/library/items/ABCD1234") + ref(),
  );
  for (const [owner, file] of [
    [identity, personal],
    ["groups/7/ABCD1234", group],
  ] as const)
    expect(choose([personal, group], owner, "old").path).toBe(file.path);
  const other = configured(yaml("identifier: ABCD1234"));
  expect(() => choose([personal, other], identity, "old")).toThrow(
    /duplicates/,
  );
  expect(
    choose([personal, { ...other, eligible: false }], identity, "old").path,
  ).toBe(personal.path);
});

test("configured scalar captures may have a literal prefix, but cannot come from a sequence", () => {
  const options = { ...itemConfig, zot: /\nidentifier: \[?([A-Z0-9]+)/gi };
  const note = (value: string) =>
    record(options, "/v/@new.md", yaml("identifier: " + value));
  expect(choose([note("ABCD1234")], identity, "").path).toBe("/v/@new.md");
  for (const value of ["[ABCD1234]", "ABCD1234-extra"]) {
    expect(note(value).legacy).toEqual([]);
    expect(() => choose([entry("@old"), note(value)], identity, "old")).toThrow(
      /library/,
    );
  }
});

test("nested metadata can warn of another owner without granting an identity", () => {
  for (const text of [
    yaml("source:\n  uri: zotero://select/library/items/ABCD1234"),
    yaml("- identifier: ABCD1234"),
    yaml("source:\n  identifier: ABCD1234"),
  ]) {
    const note = configured(text);
    expect(note.legacy).toEqual([]);
    expect(() => choose([entry("@old"), note], identity, "old")).toThrow(
      /library/,
    );
  }
});

test("configured reference destinations can only veto, including shadowed labels", () => {
  const url = "https://example.org/items/ABCD1234";
  const note = (
    body: string,
    zot = /^https:\/\/example\.org\/items\/([A-Z0-9]+)$/gi,
  ) => record({ ...itemConfig, zot }, "/v/@other.md", body);
  for (const text of [
    "[src]: " + url,
    "[src]: <" + url.replace(":", "&colon;") + '> "title"',
    "[source][src]\n\n[src]: /first\n[SRC]: " + url.replace(":", "\\:"),
    "> [a b]: /first\r\n> [A   B]:\r\n>   " + url.replace("1", "&#x31;"),
    "- [src]:\n    " + url.replace(":", "&#58;"),
    "[x\\]:y]: " + url.replace(":", "&#x3a;"),
    yaml("aliases: [Source]") + "[src]: " + url,
  ]) {
    const other = note(text);
    expect(other.legacy, text).toEqual([]);
    expect(other.uncertainKeys, text).toContain("ABCD1234");
    for (const candidates of [[other], [entry("@old"), other]])
      expect(() => choose(candidates, identity, "old"), text).toThrow(
        /library/,
      );
  }
  const mixed = note(
    "[src]: " + url.replace("1", "&#49;"),
    /items\/([A-Z0-9]+)/gi,
  );
  expect(mixed.uncertainKeys).toEqual(
    expect.arrayContaining(["ABCD", "ABCD1234"]),
  );
  const normalized = note(
    "[src]: <https://example.org/a b/ABCD1234>",
    /a%20b\/([A-Z0-9]+)/gi,
  );
  expect(normalized.uncertainKeys).toContain("ABCD1234");
});

test("inactive definitions and unrelated text leave qualified callouts usable", () => {
  const options = { ...itemConfig, zot: /example\.org\/items\/([A-Z0-9]+)/gi };
  const definition = "[src]: https&#58;//example.org/items/ABCD1234";
  for (const example of [
    "    " + definition,
    "`" + definition + "`",
    "- Example\n\n    ~~~\n    " + definition + "\n    ~~~",
    "[src]: https&#58;//example.org/other/ABCD1234",
    "%% begin questions %%\n\n" + definition,
  ]) {
    const other = record(options, "/v/@other.md", example);
    expect(other.uncertainKeys, example).toEqual([]);
    expect(other.legacy).toEqual([]);
    for (const lib of ["library", "groups/7"]) {
      const real = record(options, "/v/@real.md", "> [!info]\n> " + ref(lib));
      expect(choose([other, real], lib + "/ABCD1234", "").path).toBe(real.path);
    }
  }
});

test("a configured capture cannot borrow ownership from a definition", () => {
  const url = "https://example.org/items/ABCD1234";
  const body = "Source\n\n[src]: " + url;
  const zot = /Source(?=\s+\[src\]: https:\/\/example\.org\/items\/(\w+))/gi;
  const note = record({ ...itemConfig, zot }, "/v/@other.md", body);
  expect(note.legacy).toEqual([]);
  expect(() => choose([note], identity, "")).toThrow(/library/);
});

test("an earlier YAML capture and a qualified link cannot hide a conflicting definition", () => {
  const zot = /(?:identifier: |example\.org\/items\/)(\w+)/gi;
  const header = yaml("identifier: ABCD1234\naliases: [Example]");
  const other = "[src]: https://example.org/items/EFGH&#53;678";
  for (const link of ["", "> [!info]\n> " + ref() + "\n\n"]) {
    const note = record(
      { ...itemConfig, zot },
      "/v/@other.md",
      header + link + other,
    );
    for (const key of [identity, "groups/7/EFGH5678"])
      expect(() => choose([note], key, "")).toThrow(/library/);
  }
});

test("a matching web reference agrees only with its qualified library in the same file", () => {
  const options = {
    ...itemConfig,
    personalID: "1",
    zot: /zotero\.org\/(?:users|groups)\/\d+\/items\/(\w+)/gi,
  };
  const file = (text: string) => record(options, "/v/@new.md", text);
  for (const lib of ["library", "groups/7"]) {
    const id = lib + "/ABCD1234";
    const owner = lib === "library" ? "users/1" : lib;
    const definition = (who: string) =>
      "[src]: https&#58;//www.zotero.org/" + who + "/items/ABCD1234";
    const link = "> [!info]\n> " + ref(lib) + "\n\n";
    for (const use of ["", "[Source][src]\n\n"]) {
      const note = file(link + use + definition(owner));
      expect(choose([entry("@old"), note], id, "old").path).toBe(note.path);
      expect(() =>
        choose([note, file(definition(owner))], id, "old"),
      ).toThrow();
      for (const other of [
        "groups/8",
        lib === "library" ? "groups/7" : "users/1",
      ]) {
        expect(() =>
          choose([file(link + use + definition(other))], id, "old"),
        ).toThrow();
        expect(() =>
          choose(
            [
              file(
                link +
                  '<a href="' +
                  definition(other).slice(7) +
                  '">Source</a>',
              ),
            ],
            id,
            "old",
          ),
        ).toThrow();
      }
    }
  }
});

test("unrelated callout syntax does not hide a literal item field", () => {
  for (const tail of ["", "\n> See [[Methods]]"]) {
    const note = configured(
      "> [!info] Metadata\n> identifier: ABCD1234" + tail,
    );
    expect(choose([note], identity, "")).toEqual({
      path: note.path,
      fallback: false,
    });
  }
});

test("a web source must agree with the whole personal item beside a link", () => {
  const opts = { ...itemConfig, personalID: "7" };
  const file = (owner: string) =>
    record(
      opts,
      "/v/@new.md",
      yaml(
        'title: "A < B, $$ and %%"\nsource: https://www.zotero.org/' + owner,
      ) + "identifier: ABCD1234 [docs](/docs)",
    );
  const same = file("users/7/items/ABCD1234");
  expect(choose([same], identity, "").path).toBe(same.path);
  for (const owner of [
    "users/7/items/EFGH5678",
    "users/8/items/ABCD1234",
    "groups/7/items/EFGH5678",
  ])
    expect(() => choose([file(owner)], identity, "")).toThrow(/library/);
});

test("configured labels and arbitrary links cannot grant authority", () => {
  const url = "https://example.org/items/ABCD1234";
  for (const [source, zot] of [
    [
      "Item ID: [ABCD1234](" + url + ")",
      /Item ID: \[([A-Z0-9]{8})\]\(https:\/\/example\.org\/items\/\1\)/gi,
    ],
    ["[identifier: ABCD1234](" + url + ")", itemConfig.zot],
    ["identifier: [ABCD1234](/docs)", /identifier: (?=\[(\w+)\])/gi],
    ["[label](" + url + ")", cfg.zot],
    ['<a href="' + url + '">identifier: ABCD1234</a>', itemConfig.zot],
  ] as const) {
    const note = record({ ...itemConfig, zot }, "/v/@other.md", source);
    expect(note.legacy).toEqual([]);
    expect(note.uncertainKeys).toContain("ABCD1234");
    expect(() => choose([entry("@old"), note], identity, "old")).toThrow();
  }
});

test("raw, escaped and decoded HTML vetoes are independent of earlier matches and inactive examples", () => {
  const options = {
    ...itemConfig,
    zot: /(?:identifier: |https:\/\/example\.org\/items\/)([A-Z0-9]{8})/gi,
  };
  const file = (s: string) => record(options, "/v/@other.md", s);
  const anchor =
    '<a title=">" href="https://example.org/items/ABCD1234">Item</a>';
  for (const wrap of [
    "<!-- X -->",
    "<code>X</code>",
    "<pre>\nX\n</pre>",
    "~~~\nX\n~~~",
    "`X`",
  ]) {
    const inactive = file(wrap.replace("X", anchor));
    expect(choose([entry("@old"), inactive], identity, "old").path).toBe(
      "/v/@old.md",
    );
  }
  for (const url of [
    "https&colon;//example.org/items/EFGH5678",
    "https://example.org/items/EFGH&#53;678",
    "https://example.org/items/EFGH%35678",
    "https\\://example.org/items/EFGH5678",
  ]) {
    const active = file(
      yaml("identifier: ABCD1234") +
        ref() +
        "\n\n<div>\n<!-- " +
        anchor +
        " -->" +
        anchor.replace(/https:.*?"/, url + '"') +
        "\n</div>",
    );
    expect(active.uncertainKeys).toContain("EFGH5678");
    expect(() => choose([active], identity, "")).toThrow();
  }
});

test("bare web identities preserve owner type and number even with the same key", () => {
  const options = {
    ...itemConfig,
    personalID: "7",
    zot: /zotero\.org\/(?:users|groups)\/\d+\/items\/(\w+)/gi,
  };
  const url = (owner: string) =>
    "https://www.zotero.org/" + owner + "/items/ABCD1234";
  for (const library of ["library", "groups/7"]) {
    const id = library + "/ABCD1234";
    const real = library === "library" ? "users/7" : library;
    const file = (value: string) =>
      record(options, "/v/@new.md", ref(library) + "\n\n" + value);
    expect(choose([file(url(real))], id, "").path).toBe("/v/@new.md");
    for (const owner of ["groups/7", "groups/8", "users/7", "users/8"]) {
      if (owner === real) continue;
      for (const value of [
        url(owner),
        url(real) + "\n" + url(owner),
        url(owner).replace("/7/", "/%37/").replace("/8/", "/%38/"),
        url(owner).replace("s/", "&#115;/"),
      ])
        expect(() => choose([file(value)], id, "")).toThrow(/library/);
    }
  }
});
