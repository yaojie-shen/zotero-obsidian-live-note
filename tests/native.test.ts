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
      "samples/@paper",
      "---\ntitle: Title\naliases: [FINDME]\nauthor: Jane\ncitekey: paper\n---\n" +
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
const prefix = "\ufefftitle\r\n%% begin alpha %%$&  \n%% end alpha %%",
  suffix = "%% begin omega %%\nPRIVATE  \r\n%% end omega %%\nfooter";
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
    suffix + suffix,
    doc(prefix),
    doc("%% begin x %%%% end x %%"),
    doc("%% end alpha %%"),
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

test("code and YAML examples do not establish identity", () => {
  for (const s of [
    "    " + ref(),
    "\t" + ref(),
    "~~~markdown\n" + ref() + "\n~~~",
    "\x60\x60\x60\n" + ref() + "\n\x60\x60\x60",
    "\x60" + ref() + "\x60",
    "\x60\x60a\n" + ref() + "\nb\x60\x60",
    "<pre>" + ref() + "</pre>",
    "<!-- " + ref() + " -->",
    "---\nexample: '" + ref() + "'\n---",
  ])
    expect(() => choose([entry("sample", s)], identity, "paper")).toThrow();
  for (const yaml of [
    "citekey: [paper, other]",
    "citekey: [other, paper]",
    "citekey: paper\ncitekey: other",
    "citekey:\n  key: paper",
  ]) {
    expect(() =>
      choose([entry("@paper", "---\n" + yaml + "\n---")], identity, "paper"),
    ).toThrow();
  }
  expect(
    choose([entry("custom", "---\ncitekey: paper\n---")], identity, "paper")
      .fallback,
  ).toBe(true);
});

test.each(["> ", "  > ", ">> ", "> > ", ">   > ", "   > > > "])(
  "qualified links in quoted headers %j retain their library",
  (prefix) => {
    const personal = entry(
      "actual",
      prefix + "[!info] Source\n" + prefix + ref(),
    );
    const group = entry("@paper", prefix + ref("groups/42"));
    expect(choose([personal, group], identity, "paper").path).toBe(
      personal.path,
    );
    expect(choose([personal, group], "groups/42/ABCD1234", "other").path).toBe(
      group.path,
    );
    expect(() => choose([group], identity, "paper")).toThrow();
  },
);
test.each(["~~~", "\x60\x60\x60"])(
  "fence closers stay in the same container (%s)",
  (fence) => {
    const real = entry("@paper");
    for (const body of [
      fence + "\n> " + fence + "\n" + ref() + "\n" + fence,
      "> " + fence + "\n> > " + fence + "\n> " + ref() + "\n> " + fence,
      "> " + fence + "\n" + fence + "\n" + ref() + "\n" + fence,
      "> > " + fence + "\n> > " + ref() + "\n> > " + fence,
      ">     " + ref(),
      "> \x60" + ref() + "\x60",
      "> <code>" + ref() + "</code>",
    ]) {
      expect(
        choose([entry("example", body), real], identity, "paper").path,
      ).toBe(real.path);
    }
    for (const body of [
      "> " +
        fence +
        "\n> " +
        ref("groups/42") +
        "\n> " +
        fence +
        "\n> " +
        ref(),
      "> > " + fence + "\n> > " + ref("groups/42") + "\n> " + ref(),
      "> " + fence + "\n> " + ref("groups/42") + "\n\n" + ref(),
      "    " + fence + "\n\n" + ref(),
    ])
      expect(
        choose([entry("actual", body), real], identity, "paper").path,
      ).toBe("/v/actual.md");
  },
);
test("conflicting or malformed callout identities cannot authorize fallback", () => {
  for (const text of [
    "> " + ref() + "\n> " + ref("groups/42"),
    "> " + ref() + "\n> [Other](zotero://select/groups/42/items/ABCD1234)",
    "> [Open in Zotero](zotero://select/library/items/BAD)",
    "> [Reference](zotero://select/groups/42/items/ABCD1234)",
  ])
    expect(() => choose([entry("@paper", text)], identity, "paper")).toThrow();
});

test("multiline examples cannot promote a quoted link to a real identity", () => {
  for (const example of [
    "<!--\n> " + ref() + "\n-->",
    "<pre>\n> " + ref() + "\n</pre>",
    "<code>\n> " + ref() + "\n</code>",
  ]) {
    const real = entry("@paper");
    expect(
      choose([entry("example", example), real], identity, "paper").path,
    ).toBe(real.path);
  }
});

test("identity requires a parsed link, not its text or an image label", () => {
  for (const sample of [
    "\\" + ref(),
    "!" + ref(),
    "Sample <code>" + ref() + "</code>",
    "[Open in Zotero](" +
      "\x60zotero://select/library/items/ABCD1234\x60" +
      ")",
  ]) {
    expect(entry("example", sample).links).toEqual([]);
    expect(() =>
      choose([entry("example", sample)], identity, "paper"),
    ).toThrow();
  }
});

test("CommonMark preserves legitimate resumed links after nested examples", () => {
  for (const source of [
    "2) Example\n\n   -\n       ~~~md\n     EXAMPLE\n       ~~~",
    "> 1. Header\n>\n>    ---\n>\n>        EXAMPLE",
    "  *\n\t~~~md\n\tEXAMPLE\n\t~~~",
    "_  _  _\n\n\tEXAMPLE",
    "Paragraph\n---\n\n    EXAMPLE",
  ]) {
    const example = source.replace("EXAMPLE", ref("groups/42"));
    const real = entry("actual", example + "\n\n> [!info] Source\n> " + ref());
    expect(real.links).toEqual([identity]);
    expect(choose([real, entry("@paper")], identity, "paper").path).toBe(
      real.path,
    );
    expect(() => choose([real], "groups/42/ABCD1234", "other")).toThrow();
  }
});

function markEntry(text: string, pattern: string) {
  const c = settings((k) =>
    k === "mdbc.sourcedir"
      ? "/v"
      : k === "mdbc.matchstrategy"
        ? "zotitemkey"
        : k === "mdbc.zotkeyregexp"
          ? pattern
          : undefined,
  );
  return record(c, "/v/record.md", text);
}
const itemPattern = "(?:## Item ID:|[*][*]identifier:[*][*]) ([A-Z0-9]+)";
test("item expressions use original syntax and exclude literal code, tags and protected text", () => {
  for (const text of [
    "## Item ID: ABCD1234",
    "**identifier:** ABCD1234",
    "> ## Item ID: ABCD1234",
    "**identifier:** ABCD1234 and \x60**identifier:** BAD00000\x60",
  ]) {
    const e = markEntry(text, itemPattern);
    expect(e.legacy).toEqual(["ABCD1234"]);
    expect(choose([e], identity, "paper").path).toBe(e.path);
  }
  for (const text of [
    "---\ntitle: '## Item ID: ABCD1234'\n---",
    "~~~\n## Item ID: ABCD1234\n~~~",
    "    ## Item ID: ABCD1234",
    "\x60**identifier:** ABCD1234\x60",
    "<code>**identifier:** ABCD1234</code>",
    '<a title="## Item ID: ABCD1234">link</a>',
    "<!-- ## Item ID: ABCD1234 -->",
    "%% begin custom %%\n## Item ID: ABCD1234\n%% end custom %%",
  ])
    expect(markEntry(text, itemPattern).legacy).toEqual([]);
});
test("reference resolution and URL normalization cannot manufacture item evidence", () => {
  for (const text of [
    "[Article][ref]\n\n[ref]: https://example.org/items/ABCD1234",
    "[Article](https://example.org/items/ABCD1234 'source')",
    "[Article](https://example.org/items/ABCD123&#52;)",
    "[Article](https://example.org/a&#32;b/items/ABCD1234)",
  ]) {
    const e = markEntry(text, "example.org/(?:a%20b/)?items/([A-Z0-9]+)[)]");
    expect(e.legacy).toEqual([]);
    expect(() => choose([e], identity, "paper")).toThrow();
  }
  for (const text of [
    "[Open in Zotero][ref]\n\n[ref]: zotero://select/library/items/ABCD1234",
    ref().replace("ABCD1234", "ABCD123&#52;"),
    ref().replace("library", "librar&#121;"),
  ]) {
    const e = entry("@paper", text);
    expect(e.links).toEqual([]);
    expect(() => choose([e], identity, "paper")).toThrow();
  }
});
test("HTML conflicts are detected without interpreting examples as destination links", () => {
  const uri = "zotero://select/groups/42/items/ABCD1234";
  for (const value of [
    '<a href="' + uri + '">Link</a>',
    "<A HREF='" + uri + "'>Link</A>",
    "<a href=" + uri + ">Link</a>",
    '<a title=">" href = "' + uri.replace(":", "&#58;") + '">Link</a>',
    "<div>\n<a\nhref='" + uri + "'>Source</a>\n</div>",
  ]) {
    const e = entry("@paper", value);
    expect(e.references).toContain("groups/42/ABCD1234");
    expect(e.links).toEqual([]);
    expect(() => choose([e], identity, "paper")).toThrow();
    expect(() =>
      choose([entry("@paper", ref() + "\n\n" + value)], identity, "paper"),
    ).toThrow();
    for (const example of [
      "~~~html\n" + value + "\n~~~",
      "<pre>" + value + "</pre>",
      "<!-- " + value + " -->",
    ]) {
      expect(
        choose([entry("@paper", example)], identity, "paper").fallback,
      ).toBe(true);
    }
  }
});
test("a direct link cannot override conflicting explicit YAML or a configured item key", () => {
  const yaml = "---\ncitekey: other\n---\n";
  expect(() =>
    choose([entry("document", yaml + ref())], identity, "paper"),
  ).toThrow();
  const e = markEntry("## Item ID: ZX987654\n\n" + ref(), itemPattern);
  expect(() => choose([e], identity, "paper")).toThrow();
});

test("a configured item key cannot cancel a conflicting destination", () => {
  for (const target of [
    "[Source](zotero://select/library/items/ZX987654)",
    "[Source][ref]\n\n[ref]: zotero://select/library/items/ZX987654",
    "[Source](zotero://select/library/items/ZX98765&#52;)",
  ]) {
    const e = markEntry("## Item ID: ABCD1234\n\n" + target, itemPattern);
    expect(() => choose([e], identity, "paper")).toThrow();
  }
});
test("encoded HTML destinations block a duplicate without supplying identity", () => {
  const e = entry(
    "other",
    '<a href="zotero://select/library/items/%41BCD1234">Reference</a>',
  );
  expect(e.links).toEqual([]);
  expect(() => choose([entry("@paper"), e], identity, "paper")).toThrow();
});

test("unused definitions and YAML are vetoes only, and literal examples remain inert", () => {
  const uri = "zotero://select/library/items/ABCD1234";
  for (const s of [
    "[ref]: " + uri,
    "[ref]: https://example.org\n[REF]: <" + uri + ">",
    "---\nsource: '" + uri + "'\n---\n",
  ]) {
    const e = entry("document", s);
    expect(e.links).toEqual([]);
    expect(() => choose([e, entry("@paper")], identity, "paper")).toThrow();
  }
  const expression = "identifier: ([A-Z0-9]+)";
  const e = markEntry("---\nidentifier: ABCD1234\n---\nDocument", expression);
  expect(e.legacy).toEqual([]);
  expect(() => choose([e], identity, "paper")).toThrow();
  expect(() => choose([e, entry("@paper")], identity, "paper")).toThrow();
  for (const s of [
    "~~~md\n[ref]: " + uri + "\n~~~",
    "    [ref]: " + uri,
    "---\ntitle: 'Example " + uri + "'\n---\n",
    "[ref]: https://example.org",
  ])
    expect(choose([entry("@paper", s)], identity, "paper").fallback).toBe(true);
});

test("quoting a configured YAML identifier keeps its conflict visible", () => {
  const row = markEntry(
    '---\ncitekey: paper\nidentifier: "ZX987654"\n---\nSource',
    "identifier: ([A-Z0-9]+)",
  );
  expect(row.legacy).toEqual([]);
  expect(() => choose([row], identity, "paper")).toThrow();
});

const destinationPattern = "https://example[.]org/items/([A-Z0-9]{8})";
const itemURL = "https://example.org/items/ABCD1234";
test.each([
  '[Source](URL "Title")',
  "[Source](URL 'Title')",
  "[Source](URL (Title))",
  "[Source]( URL )",
  "[Source](<URL>)",
  "[Source](\n  URL\n  'Title'\n)",
  "<URL>",
  "[Source][id]\n\n[id]: URL",
  "[Source][]\n\n[Source]: <URL> 'Title'",
  "[Source]\n\n[Source]: URL",
  "[id]: URL",
  "[id]: https://example.org\n[ID]: URL",
  "> - [id]:\n>     <URL>\n>     'Title'",
  '<a href="URL" title="Title">Source</a>',
  '<div><a href="URL">Source</a></div>',
  "![Preview](URL)",
])("indirect destination can only block a match: %s", (sample) => {
  const source = sample.replace("URL", itemURL);
  const e = markEntry(source, destinationPattern);
  expect(e.legacy).toEqual([]);
  expect(() => choose([e], identity, "paper")).toThrow();
  expect(() => choose([entry("@paper"), e], identity, "paper")).toThrow();
  const other = markEntry(
    "---\ncitekey: paper\n---\n" + source.replace("ABCD1234", "ZX987654"),
    destinationPattern,
  );
  expect(() => choose([other], identity, "paper")).toThrow();
});
test("a literal direct destination remains eligible but aliases and titles never grant ownership", () => {
  const e = markEntry("[Source](" + itemURL + ")", destinationPattern);
  expect(choose([e], identity, "paper").path).toBe(e.path);
  for (const text of [
    "[identifier: ABCD1234](https://example.org)",
    "[[Paper|identifier: ABCD1234]]",
    '<a href="https://example.org">identifier: ABCD1234</a>',
    '[Source](https://example.org "identifier: ABCD1234")',
    "[id]: https://example.org 'identifier: ABCD1234'",
    "![identifier: ABCD1234](https://example.org)",
    "[identifier: ABCD1234][link]\n\n[link]: https://example.org",
  ]) {
    const alias = markEntry(text, "identifier: ([A-Z0-9]+)");
    expect(alias.legacy).toEqual([]);
    expect(() => choose([alias], identity, "paper")).toThrow();
  }
});
test("a raw expression surrounding a destination can veto without qualifying it", () => {
  const e = markEntry(
    "[x](<" + itemURL + '> "Source")',
    "\\[x\\]\\(<https://example[.]org/items/([A-Z0-9]{8})>",
  );
  expect(e.legacy).toEqual([]);
  expect(() => choose([entry("@paper"), e], identity, "paper")).toThrow();
});
test("destination examples and non-destination title text stay inert", () => {
  for (const src of [
    "~~~\n[id]: URL\n~~~",
    "    [Source](URL 'Title')",
    "\x60[Source](URL)\x60",
    "<pre><a href='URL'>Source</a></pre>",
    "<!-- <a href='URL'>Source</a> -->",
    "[Source](https://example.org 'URL')",
    "[src]: https://example.org 'URL'",
    "%% begin notes %%\n[Source](URL 'Title')\n%% end notes %%",
  ]) {
    const sample = markEntry(src.replace("URL", itemURL), destinationPattern);
    expect(choose([entry("@paper"), sample], identity, "paper").fallback).toBe(
      true,
    );
  }
});

test.each(["https://", "https&#58;//", "https&#x3a;//", "https\\://"])(
  "every unused %s definition is checked, including a shadowed label",
  (scheme) => {
    for (const preceding of ["", "[SRC]: https://example.org\n"]) {
      const e = markEntry(
        preceding + "[src]: <" + scheme + "example.org/items/ABCD1234> 'Title'",
        destinationPattern,
      );
      expect(e.legacy).toEqual([]);
      expect(() => choose([entry("@paper"), e], identity, "paper")).toThrow();
    }
  },
);

test("normalized URLs and literal capture syntax can only veto a competing fallback", () => {
  for (const src of [
    "[Item](https://example.org/items/ABCD123&#52;)",
    "[Item](https://example.org/items/%41BCD1234)",
    "[Item](https://example.org/items/ABCD1234 'Title')",
    '[Item](https://example.org/items/ABCD1234\n"Source")',
  ]) {
    const signal = markEntry(src, destinationPattern);
    expect(signal.legacy).toEqual([]);
    expect(() =>
      choose([signal, entry("@paper")], identity, "paper"),
    ).toThrow();
  }
});

test.each([
  [
    "Item ID: [ABCD1234](URL)",
    "Item ID: \\[([A-Z0-9]{8})\\]\\(https://example[.]org/items/\\1\\)",
  ],
  ["[identifier: ABCD1234](URL 'Source')", "identifier: ([A-Z0-9]{8})"],
  [
    "[identifier: ABCD1234][source]\n\n[source]: URL",
    "identifier: ([A-Z0-9]{8})",
  ],
  ['<a href="URL">identifier: ABCD1234</a>', "identifier: ([A-Z0-9]{8})"],
  [
    '<div><a href="URL"><b>identifier: ABCD1234</b></a></div>',
    "identifier: ([A-Z0-9]{8})",
  ],
])(
  "only conflict evidence comes from a label corroborated by its destination: %s",
  (form, pattern) => {
    const sample = form.replace("URL", itemURL);
    const e = markEntry(sample, pattern);
    expect(e.legacy).toEqual([]);
    expect(e.destinationKeys.has("ABCD1234")).toBe(true);
    expect(() => choose([e], identity, "paper")).toThrow();
    expect(() => choose([e, entry("@paper")], identity, "paper")).toThrow();
    const example = markEntry("~~~\n" + sample + "\n~~~", pattern);
    expect(choose([example, entry("@paper")], identity, "paper").fallback).toBe(
      true,
    );
  },
);
test("labels cannot borrow corroboration from unrelated links or titles", () => {
  const pattern = "identifier: ([A-Z0-9]{8})";
  for (const s of [
    '[identifier: ABCD1234](https://example.org "ABCD1234") [other](' +
      itemURL +
      ")",
    '<a href="https://example.org">identifier: ABCD1234</a> <a href="' +
      itemURL +
      '">other</a>',
    '<div><a href="https://example.org">identifier: ABCD1234</a> <a href="' +
      itemURL +
      '">other</a></div>',
    "[source](" + itemURL + ' "identifier: ABCD1234")',
  ]) {
    const e = markEntry(s, pattern);
    expect(e.legacy).toEqual([]);
    expect(e.destinationKeys.size).toBe(0);
    expect(choose([e, entry("@paper")], identity, "paper").fallback).toBe(true);
  }
});
test.each([
  "https://example[.]org/open[?]source=zotero&item=([A-Z0-9]+)",
  "https://example[.]org/open[?]source=zotero&amp;item=([A-Z0-9]+)",
])("HTML source and decoded href are veto-only for %s", (pattern) => {
  const href = "https://example.org/open?source=zotero&amp;item=ABCD1234";
  for (const body of [
    '<a href="' + href + '">Source</a>',
    "<div><a href='" + href + "'>Source</a></div>",
  ]) {
    const e = markEntry(body, pattern);
    expect(e.legacy).toEqual([]);
    expect(e.destinationKeys.has("ABCD1234")).toBe(true);
  }
});
