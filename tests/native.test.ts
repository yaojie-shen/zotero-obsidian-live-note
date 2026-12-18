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
