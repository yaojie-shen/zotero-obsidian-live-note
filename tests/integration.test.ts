import { expect, test, vi } from "vitest";
import { parse } from "yaml";
import { configFile, fullNote } from "../src/core/integration";
import { createRequire } from "node:module";
import { exporter, type Command } from "../src/native/export";
import { exportAccess } from "../src/native/access";
import { mount } from "../src/native";
import * as status from "../src/native/status";
import { catalog } from "../src/native/catalog";
const { createDocument, createWindow } = createRequire(import.meta.url)(
  "@mixmark-io/domino",
);
import { toMarkdown } from "../src/core/markdown";
import {
  checkSync,
  finish,
  retained,
  importPattern,
} from "../src/core/persist";
import { render } from "../src/core/template";
import { context } from "../src/core/zotero-data";

const connector = "/v/" + configFile;
const template = "Shapes/Basic.txt";
const format = {
  templatePath: template,
  outputPathTemplate: "Box/item-{{citekey}}.md",
  imageOutputPathTemplate: "Pixels/{{citekey}}/",
};
const settings = (...exportFormats: unknown[]) =>
  JSON.stringify({ exportFormats });
const source = `---
title: "{{title}}"
---
[Open in Zotero]({{desktopURI}})
> [!info] *{{title}}*
> {{authors}} / {{date | format("YYYY-MM-DD")}} / {{relations[0].title}}
> {{attachments[0].path}} / {{abstractNote}}
{% persist "reading_plan" %}{% endpersist %}
{% for n in notes %}{{n.note}}{% endfor %}{% for a in annotations %}![[{{a.imageRelativePath}}]]{% endfor %}
{% persist "reflections" %}{% endpersist %}`;
const annotation = encodeURIComponent(
  JSON.stringify({
    annotationKey: "ANN12345",
    attachmentURI: "http://zotero.org/users/local/abcd/items/PDF12345",
    pageLabel: 3,
  }),
);
const html =
  '<div data-schema-version="9"><h2>Sample</h2><p><strong>Bold</strong> <em>italics</em> <code>f()</code></p><blockquote>Evidence</blockquote><ul><li>list</li></ul><p><span class="math">$x_i^2$</span> <a href="https://example.org">Source</a></p><p><img data-annotation="' +
  annotation +
  '"></p></div>';
function mock(group = false) {
  const fields: Record<string, string> = {
    title: "Updated: Paper",
    abstractNote: "Updated abstract\nMore",
    citationKey: "paper",
    repository: "Sample",
    archiveID: "123",
    date: "October 2021",
    extra: "Example",
    DOI: "10.1/abc",
  };
  const item = {
    id: 100,
    isRegularItem: () => true,
    libraryID: 1,
    key: "AB123456",
    itemType: "preprint",
    relatedItems: ["REL"],
    getField: (k: string) => fields[k] || "",
    getCreatorsJSON: () => [
      { creatorType: "author", firstName: "Jane", lastName: "Doe" },
      { creatorType: "author", name: "Acme" },
    ],
    getTags: () => [{ tag: "violet" }, { tag: "round" }],
    getNotes: () => [1, 2, 3],
    getAttachments: () => [4],
  };
  const children: Record<number, unknown> = {
    1: {
      id: 1,
      key: "NOTE",
      dateModified: "2021-10-16 12:00:00",
      getTags: () => [],
      getNote: () => html,
    },
    2: {
      id: 2,
      key: "TWO",
      dateModified: "2099-01-01 12:00:00",
      getTags: () => [{ tag: "orange" }],
      getNote: () => "<p>Tagged child</p>",
    },
    3: { deleted: true },
    4: {
      key: "PDF12345",
      isFileAttachment: () => true,
      isPDFAttachment: () => true,
      getFilePath: () => "/docs/A B.pdf",
      attachmentContentType: "application/pdf",
      getField: () => "Full text",
      getAnnotations: () => [
        {
          key: "ANN12345",
          annotationType: "image",
          annotationPosition: JSON.stringify({
            pageIndex: 2,
            rects: [[11.3, 22.2, 33, 44]],
          }),
        },
        { key: "NOTIMAGE", annotationType: "highlight" },
      ],
    },
  };
  const z = {
    Profile: { dir: "/profile" },
    // Exercise item-level checks with consent already established. The
    // combined tests below also use the production settings controller.
    ObsidianLiveExport: {
      accepting: () => true,
      authorize: async () => ({
        current: () => true,
        unchanged: () => true,
        revoke(error: unknown): never {
          throw error;
        },
      }),
    },
    Prefs: {
      get: (name: string): string | undefined =>
        (
          ({
            "mdbc.sourcedir": "/v",
            "mdbc.filefilterstrategy": "customfileregexp",
            "mdbc.filepattern": "^(?:item-|tile-)(.+)\\.md$",
          }) as Record<string, string>
        )[name],
    },
    launchURL: vi.fn(),
    File: {
      pathToFile: (
        p: string,
      ): { isSymlink: () => boolean; isWritable?: () => boolean } => ({
        isSymlink: () => p === "/v/link",
        isWritable: () => true,
      }),
    },
    Prompt: { confirm: vi.fn(() => 0), BUTTON_TITLE_CANCEL: 1 },
    Libraries: {
      getAll: () => [],
      get: () =>
        group
          ? { libraryType: "group", groupID: 222 }
          : { libraryType: "user" },
    },
    Items: {
      getAsync: async (ids: number[]) => ids.map((id) => children[id]),
      getByLibraryAndKeyAsync: async () => ({
        getField: (k: string) => (k === "title" ? "Prior" : "prior"),
      }),
    },
    Annotations: { getCacheImagePath: () => "/cache/library/ANN12345.png" },
  };
  return { item, z, fields, children };
}
function fixture(group = false) {
  const { item, z, fields, children } = mock(group);
  const disk = new Map<string, string>([
    [connector, settings(format)],
    ["/v/" + template, source],
    ["/cache/library/ANN12345.png", "image"],
  ]);
  const io = {
    getChildren: async (dir: string) =>
      [...disk.keys()].filter(
        (k) => k.startsWith(dir + "/") && k.endsWith(".md"),
      ),
    stat: async (p: string) => ({
      type: "regular",
      lastModified: 1,
      size: new TextEncoder().encode(disk.get(p)).length,
    }),
    read: async (p: string) => new TextEncoder().encode(disk.get(p)),
    write: vi.fn(async (p: string, bytes: Uint8Array) => {
      disk.set(p, new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes));
    }),
    exists: async (p: string) => disk.has(p),
    readUTF8: async (p: string) => disk.get(p)!,
    makeDirectory: vi.fn(async () => {}),
    writeUTF8: vi.fn(async (p: string, text: string) => {
      disk.set(p, text);
    }),
    move: vi.fn(
      async (from: string, to: string, opts?: { noOverwrite: true }) => {
        if (opts?.noOverwrite && disk.has(to)) throw Error("exists");
        disk.set(to, disk.get(from)!);
        disk.delete(from);
      },
    ),
    copy: vi.fn(
      async (from: string, to: string, opts: { noOverwrite: true }) => {
        if (!opts.noOverwrite || disk.has(to)) throw Error("overwrite");
        disk.set(to, disk.get(from)!);
      },
    ),
    remove: vi.fn(async (p: string) => {
      disk.delete(p);
    }),
  };
  const win = { document: createDocument(), TextEncoder, TextDecoder, crypto };
  const execute = exporter({ io, z, render, win, catalog: catalog(z, io) });
  const preview = vi.fn<(body: string) => void>();
  const run = (action: Command | "check" | "save") =>
    execute(item, action, () => true, preview);
  return { disk, io, run, z, fields, children, item, preview, win };
}
const path = "/v/Box/item-paper.md";
test("child HTML and metadata conversion", async () => {
  const { item, z } = mock();
  const { data } = await context(item, z, toMarkdown);
  expect(data.notes).toHaveLength(2);
  const md = data.notes[0].note;
  for (const fragment of [
    "## Sample",
    "**Bold**",
    "_italics_",
    "`f()`",
    "> Evidence",
    "list",
    "$x_i^2$",
    "[Source](https://example.org)",
    "[Go to annotation](zotero://open-pdf/library/items/PDF12345?page=3&annotation=ANN12345)",
  ])
    expect(md).toContain(fragment);
});
test("configured template receives tagged notes and cached images", async () => {
  const { disk, io, run } = fixture();
  await run("create");
  const text = disk.get(path)!;
  expect(parse(text.split("---")[1]).title).toBe("Updated: Paper");
  for (const part of [
    "> [!info] *Updated: Paper*",
    "> Jane Doe, Acme / 2021-10-01 / Prior",
    "> /docs/A B.pdf / Updated abstract",
    "Tagged child",
    "## Sample",
    "**Bold**",
    "zotero://select/library/items/AB123456",
    "%% begin reading_plan %%%% end reading_plan %%",
    "%% begin reflections %%\n\n%% end reflections %%",
    "![[Pixels/paper/image-3-x11-y22.png]]",
  ])
    expect(text).toContain(part);
  expect(text).toMatch(importPattern);
  expect(io.copy).toHaveBeenCalledTimes(1);
  await run("refresh");
  expect(io.copy).toHaveBeenCalledTimes(1);
});
test("retains custom blocks, mixed line endings and literal replacement tokens", () => {
  const src = '{% persist "reflections" %}default{% endpersist %}';
  const original =
    "%% begin reflections %%\r\n$& $1\n%% end reflections %%\r\n%% begin custom %%x%% end custom %%";
  expect(
    retained(
      finish(
        render(JSON.stringify({ source: src, data: {}, previous: original })),
        original,
      ),
    ),
  ).toEqual(retained(original));
  expect(() => checkSync("handwritten")).toThrow("Sync stopped");
  expect(() => checkSync(original + original)).toThrow("Duplicate");
  expect(() => checkSync(original + "%% begin broken %%")).toThrow(
    "Incomplete",
  );
});
test("manual commands require explicit intent and never create on a read or save", async () => {
  const { disk, run, z, io } = fixture();
  for (const action of ["check", "open", "save", "refresh"] as const)
    await expect(run(action)).rejects.toThrow("No match");
  z.Prompt.confirm.mockReturnValueOnce(1);
  await run("create");
  expect(io.copy).not.toHaveBeenCalled();
  expect(io.writeUTF8).not.toHaveBeenCalled();
  await run("create");
  expect(disk.has(path)).toBe(true);
  await run("open");
  expect(z.launchURL).toHaveBeenCalledWith(
    "obsidian://open?path=" + encodeURIComponent(path),
  );
  await expect(run("create")).rejects.toThrow("already exists");
  expect(io.move).toHaveBeenCalledTimes(1);
  expect(z.Prompt.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ defaultButton: 1 }),
  );
});
test("a racing creator wins without leaving staged notes or images", async () => {
  const { disk, run, io } = fixture();
  io.move.mockImplementationOnce(async (_, file, opts) => {
    expect(opts?.noOverwrite).toBe(true);
    disk.set(file, "other");
    throw Error("exists");
  });
  await expect(run("create")).rejects.toThrow("exists");
  expect(disk.get(path)).toBe("other");
  expect(
    [...disk.keys()].filter(
      (k) => k.includes(".zon-tmp-") || k.startsWith("/v/Pixels"),
    ),
  ).toEqual([]);
});
test("full refresh verifies a backup, keeps mixed persist bytes and rejects external changes", async () => {
  const { disk, run, fields, z, io } = fixture();
  await run("create");
  const previous = disk
    .get(path)!
    .replace("%% begin reflections %%", "%% begin reflections %%private\r\n$1");
  disk.set(path, previous);
  fields.title = "Revised";
  z.Prompt.confirm.mockReturnValueOnce(1);
  await run("refresh");
  expect(io.write).not.toHaveBeenCalled();
  await run("refresh");
  expect(io.write).toHaveBeenCalledTimes(1);
  expect(
    [...disk.entries()].find(
      ([k]) => k.startsWith("/profile") && k.endsWith(".md"),
    )?.[1],
  ).toBe(previous);
  const updated = disk.get(path)!;
  expect(updated).toContain("Revised");
  expect(retained(updated)).toEqual(retained(previous));
  await run("refresh");
  expect(io.move).toHaveBeenCalledTimes(2);
  disk.set(path, updated.replace("Sample", "Other"));
  await expect(run("refresh")).rejects.toThrow("External edit");
});
test("cancel refresh if file changes while confirmation is open", async () => {
  const { disk, run, fields, z } = fixture();
  await run("create");
  fields.title = "Revised";
  z.Prompt.confirm.mockImplementationOnce(() => {
    disk.set(path, "external");
    return 0;
  });
  await expect(run("refresh")).rejects.toThrow("File or editor changed");
  expect(disk.get(path)).toBe("external");
});
test("bad backup prevents replacement", async () => {
  const { disk, run, fields, io } = fixture();
  await run("create");
  const old = disk.get(path);
  fields.title = "Revised";
  io.write.mockImplementationOnce(async (p) => {
    disk.set(p, "bad");
  });
  await expect(run("refresh")).rejects.toThrow("Backup verification");
  expect(disk.get(path)).toBe(old);
});
test("symlink, path and citation safety", async () => {
  const { disk, run, fields } = fixture();
  for (const dir of ["../other", "link", "/abs", ".hidden"]) {
    disk.set(
      "/v/" + configFile,
      JSON.stringify({
        exportFormats: [{ ...format, outputPathTemplate: dir + "/paper.md" }],
      }),
    );
    await expect(run("create")).rejects.toThrow(/output path/i);
  }
  fields.citationKey = "../other";
  await expect(run("create")).rejects.toThrow("citation key");
});
test("an import timestamp alone never causes replacement", () => {
  const raw = "%% begin reflections %%test%% end reflections %%";
  const file = finish(raw, undefined, new Date(0));
  expect(fullNote(raw, file)).toBe(file);
});
test("date precision, case-insensitive filters, exact equality and regex", () => {
  const source = String.raw`{{ "2021" | format("YYYY-MM-DD") }} {{ "2021-10-16" | format("YYYY-MM-DD") }} {{ "bad" | format("YYYY") }} {{ ["AB","bc"] | filterby("", "startswith", "a") | join }} {{ ["one","other"] | filterby("", "equals", "one") | join }} {{ "a1" | replace(r/\d/,"x") }}`;
  expect(render(JSON.stringify({ source, data: {} }))).toBe(
    "2021-01-01 2021-10-16  AB one ax",
  );
});
test("display math and fenced code survive child HTML conversion", () => {
  const md = toMarkdown('<pre class="math">$$x_i$$</pre><pre>let x = 1;</pre>');
  expect(md).toContain("$$\nx_i\n$$");
  expect(md).toContain("```\nlet x = 1;\n```");
});
test("quoted paper titles stay valid YAML while retaining plain callout text", async () => {
  const { run, fields, disk } = fixture();
  fields.title = 'An "interesting" result';
  await run("create");
  const text = disk.get(path)!;
  expect(parse(text!.split("---")[1]).title).toEqual('An "interesting" result');
  expect(text).toContain('*An "interesting" result*');
});
test("custom output, group URI and missing annotation safety", async () => {
  const { disk, run, io } = fixture(true);
  disk.set(
    "/v/" + configFile,
    JSON.stringify({
      exportFormats: [{ ...format, outputPathTemplate: "Notes/{{citekey}}" }],
    }),
  );
  disk.delete("/cache/library/ANN12345.png");
  await expect(run("create")).rejects.toThrow("Missing image");
  expect(io.copy).not.toHaveBeenCalled();
  disk.set("/cache/library/ANN12345.png", "image");
  await run("create");
  expect(disk.get("/v/Notes/paper.md")).toContain(
    "zotero://select/groups/222/items/AB123456",
  );
});
test("plain dollar math and grouped annotation links survive conversion", () => {
  const group = encodeURIComponent(
    JSON.stringify({
      attachmentURI: "https://www.zotero.org/groups/456/items/ATT",
      annotationKey: "IMG",
      pageLabel: 8,
    }),
  );
  expect(
    toMarkdown(
      '<p>$a_i + b_j$ <span data-annotation="' + group + '">text</span></p>',
    ),
  ).toContain(
    "$a_i + b_j$ text [Go to annotation](zotero://open-pdf/groups/456/items/ATT?page=8&annotation=IMG)",
  );
});

test("escaped dollars and display math export exactly once", () => {
  expect(
    toMarkdown(
      '<p>\\$25 then <span class="math">$x+y$</span></p><pre class="math">$$2+3$$</pre>',
    ),
  ).toBe("\\$25 then $x+y$\n\n$$\n2+3\n$$");
  expect(toMarkdown("<p>\\$25 and \\$30 or $a_i$</p>")).toBe(
    "\\$25 and \\$30 or $a_i$",
  );
});

test.each([1, 2, 3, 4])("preserve %i backslashes before dollar source", (n) => {
  const source = "\\".repeat(n) + (n % 2 ? "$5" : "$a_i$");
  expect(toMarkdown("<p>" + source + "</p>")).toBe(source);
});

test("numbered markers stay literal and a nested bullet restores its task state", () => {
  const md = toMarkdown(
    '<ol start="4"><li>[b] Number<ul><li>[I] Nested</li></ul></li><li><p>[*] Plain</p></li></ol>',
  );
  expect(md).toContain("4.  \\[b\\] Number");
  expect(md).toContain("    -   [I] Nested");
  expect(md).toContain("5.  \\[\\*\\] Plain");
});
test("whole-line formatting keeps literal markers inside the original marks", () => {
  const md = toMarkdown(
    "<ul><li><strong>[b] Read</strong></li><li>[*] Read <em>now</em></li></ul><blockquote><p><strong>[!tip] Title</strong></p></blockquote>",
  );
  expect(md).toContain("**\\[b\\] Read**");
  expect(md).toContain("**\\[!tip\\] Title**");
  expect(md).toMatch(/- +\[\*\] Read [*_]now[*_]/);
});

test("adjacent formatted text does not complete an invalid marker", () => {
  expect(toMarkdown("<ul><li>[b]<strong>word</strong></li></ul>")).toContain(
    "\\[b\\]**word**",
  );
  expect(
    toMarkdown("<blockquote><p>[!info]<em>title</em></p></blockquote>"),
  ).toContain("\\[!info\\]");
});

test.each([
  ["[b]<strong> Read</strong>", "[b] **Read**"],
  ["[I]<strong><em> Nested</em></strong>", "[I] **_Nested_**"],
  ["[*]<code> inline</code>", "[*] `inline`"],
  ["[b]<em>&nbsp;Item</em>", "[b]\u00a0_Item_"],
  ["[i]<strong>word</strong>", "\\[i\\]**word**"],
  ["[b]<em><strong>Word</strong></em>", "\\[b\\]_**Word**_"],
  ["[b]<code>word</code>", "\\[b\\]`word`"],
  ["[b]<br>Next", "[b]  \n    Next"],
  ["[<strong>b</strong>] Split", "\\[**b**\\] Split"],
  ["<strong>[b] Styled</strong>", "**\\[b\\] Styled**"],
  ["<code>[b] Code</code>", "`[b] Code`"],
])(
  "task separator and adjacent rows export exactly for %s",
  (item, expected) => {
    expect(
      toMarkdown("<ul><li>Before</li><li>" + item + "</li><li>After</li></ul>"),
    ).toBe("-   Before\n-   " + expected + "\n-   After");
    expect(toMarkdown("<ul><li><p>" + item + "</p></li></ul>")).toBe(
      "-   " + expected,
    );
  },
);

test.each([
  ["[!tip]<em> Title</em>", "[!tip] _Title_"],
  ["[!summary]-<em><strong> Title</strong></em>", "[!summary]- _**Title**_"],
  ["[!tip]<em>Title</em>", "\\[!tip\\]_Title_"],
  ["[!tip]<strong><em>Title</em></strong>", "\\[!tip\\]**_Title_**"],
  ["[!tip]<br>Body", "[!tip]  \n> Body"],
  ["[!tip]<code> Title</code>", "[!tip] `Title`"],
  ["[!<em>tip</em>] Split", "\\[!_tip_\\] Split"],
  ["<strong>[!tip] Styled</strong>", "**\\[!tip\\] Styled**"],
  ["<code>[!tip] Code</code>", "`[!tip] Code`"],
])("callout separator and body export exactly for %s", (first, expected) => {
  expect(
    toMarkdown(
      "<blockquote><p>" +
        first +
        "</p><p>Same <strong>body</strong></p></blockquote>",
    ),
  ).toBe("> " + expected + "\n> \n> Same **body**");
});

test("formatted separator restores only the nested bullet in a numbered list", () => {
  expect(
    toMarkdown(
      '<ol start="4"><li>[b]<strong> Number</strong><ul><li>[b]<em> Inside</em></li></ul></li><li>Other</li></ol>',
    ),
  ).toBe("4.  \\[b\\] **Number**\n    -   [b] _Inside_\n5.  Other");
});

test("unwrapping ambiguous marker prose preserves literal brackets on export", () => {
  expect(toMarkdown("<p>[!tip] Literal</p><p>Body</p>")).toBe(
    "\\[!tip\\] Literal\n\nBody",
  );
  expect(
    toMarkdown("<blockquote><p>[!note]</p><p>[!tip] Literal</p></blockquote>"),
  ).toContain("> \\[!tip\\] Literal");
});

test("repeated subscripts, literal code dollars and narrow marker links survive export", () => {
  const html =
    '<p><span class="math">$x_i+y_j$</span> <span class="math">$a_{i}+b_{j}$</span> <code>\\$x$</code></p><ul><li>[b] <strong>Read</strong> <a href="https://example.org">paper</a></li></ul><blockquote><p>[!tip] Read <a href="https://example.org">paper</a></p></blockquote>';
  expect(toMarkdown(html)).toBe(
    "$x_i+y_j$ $a_{i}+b_{j}$ `\\$x$`\n\n-   [b] **Read** [paper](https://example.org)\n\n> [!tip] Read [paper](https://example.org)",
  );
});

test("a resumed link leaves earlier raw source literal, with breaks and marked links intact", () => {
  const link = '<a href="https://b.example">paper</a>';
  expect(
    toMarkdown("<ul><li>[b] [old](https://a.example)" + link + "</li></ul>"),
  ).toBe("-   [b] \\[old\\](https://a.example)[paper](https://b.example)");
  expect(
    toMarkdown("<blockquote><p>[!tip]-<br>" + link + "</p></blockquote>"),
  ).toBe("> [!tip]-  \n> [paper](https://b.example)");
  expect(
    toMarkdown(
      '<p><span style="background-color: #ffd40080">Read ' +
        link +
        " now</span></p>",
    ),
  ).toBe("==Read [paper](https://b.example) now==");
});

type Fixture = ReturnType<typeof fixture>;
function untouched({ io, disk }: Fixture, before: Map<string, string>) {
  for (const call of [
    io.makeDirectory,
    io.copy,
    io.write,
    io.writeUTF8,
    io.move,
    io.remove,
  ])
    expect(call).not.toHaveBeenCalled();
  expect(disk).toEqual(before);
}
function child(f: Fixture, body: string) {
  Object.assign(f.children[1]!, { getNote: () => body });
}

test.each([
  undefined,
  "{",
  "null",
  "[]",
  "{}",
  settings(),
  settings(null, format),
  JSON.stringify({ exportFormats: { 0: format } }),
])(
  "no first format (%j) stops creation without side effects",
  async (value) => {
    const f = fixture();
    if (value === undefined) f.disk.delete(connector);
    else f.disk.set(connector, value);
    const before = new Map(f.disk);
    await expect(f.run("create")).rejects.toThrow(/Zotero Integration/);
    untouched(f, before);
  },
);

test.each([
  ["templatePath", /template file/i],
  ["outputPathTemplate", /output path/i],
  ["imageOutputPathTemplate", /image folder/i],
] as const)("invalid %s fails before any writes", async (name, message) => {
  for (const value of [
    undefined,
    null,
    42,
    {},
    [],
    " ",
    "link/x",
    "/abs",
    "../x",
    ".hidden",
    "bad\\path",
    "a//b",
    "bad\n",
    "{%",
    "{{unknown}}",
    "prefix-{{unknown}}",
    "{{ ' ' }}",
  ]) {
    const f = fixture();
    f.disk.set(connector, settings({ ...format, [name]: value }, format));
    const before = new Map(f.disk);
    await expect(f.run("create"), String(value)).rejects.toThrow(message);
    untouched(f, before);
  }
});

test.each([
  "partial/",
  "bad/   ",
  "bad/   /x",
  "bad/{{missing}}.md",
  "one.md/x",
])("invalid output %s never stages images", async (outputPathTemplate) => {
  const f = fixture();
  f.disk.set("/v/one.md", "existing");
  f.disk.set(connector, settings({ ...format, outputPathTemplate }));
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/output path/i);
  untouched(f, before);
});

test.each(["", "   ", "{% bad %}", "---\nx: [\n---\n" + source])(
  "unusable template blocks writes",
  async (value) => {
    const f = fixture();
    f.disk.set("/v/" + template, value);
    const before = new Map(f.disk);
    await expect(f.run("create")).rejects.toThrow(/template/i);
    untouched(f, before);
  },
);

test("manual and automatic updates retain a matched path across format changes", async () => {
  const f = fixture();
  const { disk, run, fields } = f;
  const second = {
    templatePath: "Stencil.md",
    outputPathTemplate: "Nest/Inside/tile-{{citekey}}",
    imageOutputPathTemplate: "Art",
  };
  disk.delete("/v/" + template);
  disk.set("/v/Stencil.md", "Alternate\n" + source);
  disk.set(connector, settings(second, format));
  await run("create");
  const dest = "/v/Nest/Inside/tile-paper.md";
  expect(disk.get(dest)).toContain("Alternate");
  expect(disk.get(dest)).toContain("![[Art/image-3-x11-y22.png]]");
  expect(disk.get("/v/Art/image-3-x11-y22.png")).toBe("image");
  const changed = {
    templatePath: second.templatePath,
    imageOutputPathTemplate: "New/Color",
  };
  disk.set(connector, settings(changed));
  fields.title = "Two";
  await run("refresh");
  expect(disk.get(dest)).toContain("Two");
  expect(disk.get("/v/New/Color/image-3-x11-y22.png")).toBe("image");
  const original = disk
    .get(dest)!
    .replace("%% begin reflections %%", "%% begin reflections %%keep\r\n");
  disk.set(dest, original);
  await expect(run("check")).resolves.toMatch(/Verified/);
  disk.set(
    connector,
    settings({
      ...changed,
      outputPathTemplate: "Elsewhere.md",
      imageOutputPathTemplate: "More",
    }),
  );
  child(f, html.replace("Bold", "Auto"));
  fields.title = "Three";
  await expect(run("save")).resolves.toMatch(/Exported/);
  expect(disk.get(dest)).toContain("**Auto**");
  expect(disk.get(dest)).toContain("![[More/image-3-x11-y22.png]]");
  expect(disk.get("/v/More/image-3-x11-y22.png")).toBe("image");
  expect(disk.get(dest)).not.toContain("Three");
  expect(retained(disk.get(dest)!)).toEqual(retained(original));
  expect(disk.has("/v/Elsewhere.md")).toBe(false);
  expect(disk.has(path)).toBe(false);
});

test("text-only exports omit unused settings, and navigation works without any format", async () => {
  const f = fixture();
  child(f, "<p>First</p>");
  f.disk.set(
    connector,
    settings({
      templatePath: template,
      outputPathTemplate: format.outputPathTemplate,
    }),
  );
  await f.run("create");
  f.disk.set(connector, settings({ templatePath: template }));
  f.fields.title = "Second";
  await f.run("refresh");
  expect(f.disk.get(path)).toContain("Second");
  child(f, "<p>Third</p>");
  await f.run("save");
  expect(f.disk.get(path)).toContain("Third");
  f.disk.delete(connector);
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await f.run("open");
  expect(f.z.launchURL).toHaveBeenCalledOnce();
  for (const action of ["check", "refresh", "save"] as const)
    await expect(f.run(action)).rejects.toThrow(/Zotero Integration/);
  untouched(f, before);
});

test.each(["check", "save", "refresh"] as const)(
  "a missing image folder blocks %s before backup or copy",
  async (action) => {
    const f = fixture();
    await f.run("create");
    vi.clearAllMocks();
    child(f, html.replace("Bold", "Change"));
    f.disk.set(connector, settings({ templatePath: template }));
    const before = new Map(f.disk);
    await expect(f.run(action)).rejects.toThrow(/image folder/i);
    untouched(f, before);
  },
);

test("a chosen vault never borrows a format from MarkDB", async () => {
  const f = fixture();
  const get = f.z.Prefs.get;
  f.z.Prefs.get = (k) => (k === "obsidianlive.sourcedir" ? "/second" : get(k));
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/Zotero Integration/);
  untouched(f, before);
});

test.each(["vault", "format", "template"] as const)(
  "a %s switch during confirmation invalidates the plan",
  async (kind) => {
    const f = fixture();
    let before = new Map(f.disk);
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      if (kind === "vault")
        f.z.Prefs.get = (k) =>
          k === "mdbc.sourcedir" ? "/different" : undefined;
      if (kind === "format")
        f.disk.set(
          connector,
          settings({ ...format, outputPathTemplate: "Other" }),
        );
      if (kind === "template") f.disk.set("/v/" + template, "Revised" + source);
      before = new Map(f.disk);
      return 0;
    });
    if (kind === "vault") await expect(f.run("create")).resolves.toBe("");
    else await expect(f.run("create")).rejects.toThrow(/changed/i);
    untouched(f, before);
  },
);

test.each(["", "relative", "/v/link"])(
  "invalid selected root %j cannot fall back to another vault",
  async (root) => {
    const f = fixture();
    const get = f.z.Prefs.get;
    f.z.Prefs.get = (k) => (k === "obsidianlive.sourcedir" ? root : get(k));
    const before = new Map(f.disk);
    await expect(f.run("create")).rejects.toThrow(/vault|symlink/i);
    untouched(f, before);
  },
);

test("unreadable vault stops before export with setup guidance", async () => {
  const f = fixture();
  f.io.getChildren = async () => {
    throw Error("not found");
  };
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/vault folder/);
  untouched(f, before);
});

test.each(["template", "ancestor", "output", "symlink"] as const)(
  "preflight rejects %s conflicts before staging",
  async (kind) => {
    const f = fixture();
    if (kind === "template") {
      await f.run("create");
      f.disk.set(
        connector,
        settings({ ...format, templatePath: path.slice(3) }),
      );
      vi.clearAllMocks();
    }
    if (kind === "ancestor")
      f.disk.set(
        connector,
        settings({
          ...format,
          imageOutputPathTemplate: "Box/item-paper.md/Color",
        }),
      );
    if (kind === "output")
      f.disk.set(
        connector,
        settings({
          ...format,
          outputPathTemplate: "Pixels/paper/image-3-x11-y22.png/one",
        }),
      );
    if (kind === "symlink")
      f.z.File.pathToFile = (p) => ({
        isSymlink: () => p === "/v/" + configFile,
      });
    const before = new Map(f.disk);
    await expect(
      f.run(kind === "template" ? "refresh" : "create"),
    ).rejects.toThrow(/Zotero Integration/i);
    untouched(f, before);
  },
);

test("an invalid second image cannot leave a first image or directory", async () => {
  const f = fixture();
  child(f, html + '<img data-attachment-key="FILE0002">');
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/missing image/);
  untouched(f, before);
});

test("if the template changes during staging, discard the staged note and image", async () => {
  const f = fixture();
  f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
    f.disk.set(p, text);
    f.disk.set("/v/" + template, "Changed");
  });
  await expect(f.run("create")).rejects.toThrow(/changed/i);
  expect(f.io.copy).toHaveBeenCalledOnce();
  expect(f.disk.has(path)).toBe(false);
  expect(
    [...f.disk.keys()].filter(
      (k) => k.includes(".zon-tmp-") || k.includes("Pixels"),
    ),
  ).toEqual([]);
});

test("only the selected vault supplies the template, note and image destinations", async () => {
  const f = fixture();
  const get = f.z.Prefs.get;
  f.z.Prefs.get = (k) => (k === "obsidianlive.sourcedir" ? "/second/" : get(k));
  const alt = {
    templatePath: "布局.txt",
    imageOutputPathTemplate: "Paint pots",
    outputPathTemplate: "tile-{{citekey}}.MD",
  };
  const key = "/second/" + configFile;
  f.disk.set(key, settings(alt));
  f.disk.set("/second/布局.txt", "Selected\n" + source);
  f.disk.set(path, "Unrelated");
  const before = new Map(f.disk);
  await f.run("create");
  expect(f.disk.get("/second/tile-paper.MD")).toMatch(/^Selected/);
  expect(f.disk.get("/second/Paint pots/image-3-x11-y22.png")).toBe("image");
  for (const [p, value] of before) expect(f.disk.get(p)).toBe(value);
  const [file, record] = state(f);
  expect(JSON.parse(record).children).toEqual(["NOTE", "TWO"]);
  expect(
    [...f.disk.keys()].filter((k) => !before.has(k) && k !== file),
  ).toEqual([
    "/second/Paint pots/image-3-x11-y22.png",
    "/second/tile-paper.MD",
  ]);
});

const cache = "/cache/library/ANN12345.png";
const image = "/v/Pixels/paper/image-3-x11-y22.png";
const embed = "![[{{a.imageRelativePath}}]]";
const guard =
  '{% if not (n.tags | filterby("tag", "equals", "orange") | length) %}';
const loop = (body: string) =>
  source.replace(
    /{% for n .*{% endfor %}/,
    "{% for n in notes %}" + guard + body + "{% endif %}{% endfor %}",
  );
const inner = loop(`{{n.note | trim}}
{% for a in annotations %}{% if a.id in n.note %}${embed}{% endif %}{% endfor %}`);
const outer = loop(
  "{{n.note}}{% endif %}{% endfor %}{% for a in annotations %}{% if a.type == 'image' %}" +
    embed,
);
function filtered(f: Fixture, layout: string, hidden = html) {
  child(f, "<p>Visible</p>");
  Object.assign(f.children[2]!, { getNote: () => "<p>Omitted</p>" + hidden });
  f.disk.set("/v/" + template, layout);
}
function state(f: Fixture) {
  return [...f.disk.entries()].find(
    ([k]) => k.startsWith("/profile/") && k.endsWith(".json"),
  )!;
}

test.each([
  ["inner", inner],
  ["global", outer],
])(
  "%s annotation loop excludes hidden text, image, proposal and baseline",
  async (_, layout) => {
    const f = fixture();
    filtered(f, layout);
    await f.run("create");
    const created = f.disk.get(path)!;
    f.fields.title = "Refresh";
    await f.run("refresh");
    const refreshed = f.disk.get(path)!;
    await f.run("check");
    child(f, "<p>Edited</p>");
    await f.run("save");
    const saved = f.disk.get(path)!;
    expect(saved).toContain("Edited");
    expect(refreshed).toContain("Refresh");
    expect(created).toContain("Visible");
    expect({
      embed: [created, refreshed, saved].some((s) => s.includes("ANN12345")),
      image: f.disk.has(image),
      copies: f.io.copy.mock.calls.length,
      children: JSON.parse(state(f)[1]).children,
      exposed: f.preview.mock.calls.some(([s]) =>
        /Omitted|ANN12345|Sample/.test(s),
      ),
    }).toEqual({
      embed: false,
      image: false,
      copies: 0,
      children: ["NOTE"],
      exposed: false,
    });
    for (const [p, bytes] of f.disk)
      if (p.startsWith("/profile") || p === path)
        expect(bytes).not.toMatch(/Omitted|ANN12345|Sample|TWO/);
  },
);

test.each(["plain", "embedded", "annotation"])(
  "excluded %s child needs no image folder or readable file",
  async (kind) => {
    const f = fixture();
    filtered(
      f,
      inner,
      kind === "embedded"
        ? '<img data-attachment-key="FILE0002">'
        : kind === "annotation"
          ? html
          : "",
    );
    f.disk.delete(cache);
    f.disk.set(
      connector,
      settings({
        ...format,
        imageOutputPathTemplate: undefined,
        outputPathTemplate:
          "Box/item-{{ citekey }}{% if notes[1] %}-extra{% endif %}",
      }),
    );
    await f.run("create");
    expect(f.disk.get(path)).toContain("Visible");
    f.fields.title = "Revised";
    await f.run("refresh");
    child(f, "<p>New</p>");
    await f.run("save");
    expect(JSON.parse(state(f)[1]).children).toEqual(["NOTE"]);
    expect(f.io.copy).not.toHaveBeenCalled();
  },
);

test.each([
  ["inner", inner],
  ["global", outer],
])(
  "%s loop keeps a repeated annotation shared with an excluded owner only once",
  async (_, layout) => {
    const f = fixture();
    filtered(f, layout);
    child(f, html + html);
    await f.run("create");
    expect(f.disk.get(path)!.match(/!\[\[Pixels/g)).toHaveLength(1);
    expect(f.io.copy).toHaveBeenCalledOnce();
    expect(f.disk.get(image)).toBe("image");
    f.fields.title = "Revised";
    await f.run("refresh");
    expect(JSON.parse(state(f)[1]).children).toEqual(["NOTE"]);
  },
);

test("a note read outside its filter does not authorize a global image", async () => {
  const f = fixture();
  filtered(
    f,
    outer
      .replace(guard, "{% set body = n.note %}" + guard)
      .replace("{{n.note}}", "{{body}}"),
  );
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/filter|participat/i);
  untouched(f, before);
});
test("no selected children stops before manual confirmation", async () => {
  const f = fixture();
  filtered(f, inner, "");
  Object.assign(f.children[1]!, { getTags: () => [{ tag: "orange" }] });
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/filter|child/i);
  expect(f.z.Prompt.confirm).not.toHaveBeenCalled();
  untouched(f, before);
});
test("included annotation with a missing embed still fails", async () => {
  const f = fixture();
  f.disk.set("/v/" + template, loop("{{n.note}}"));
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/dropped an annotation/);
  untouched(f, before);
});

test("legacy subset baseline cannot silently publish an added child or a proposal", async () => {
  const prior = fixture();
  prior.item.getNotes = () => [1];
  await prior.run("create");
  prior.fields.title = "Revised";
  await prior.run("refresh");
  const f = fixture();
  for (const [p, v] of prior.disk) f.disk.set(p, v);
  const [file, raw] = state(f);
  const { hash, children } = JSON.parse(raw);
  expect(children).toEqual(["NOTE"]);
  f.disk.set(file, JSON.stringify({ hash, children }));
  const before = new Map(f.disk);
  for (const action of ["check", "save"] as const)
    await expect(f.run(action)).rejects.toThrow(/filter|review/i);
  expect(f.preview).not.toHaveBeenCalled();
  untouched(f, before);
});
test.each(["removed", "unhidden", "retagged"])(
  "a %s child pauses before preview and leaves the verified import intact",
  async (kind) => {
    const f = fixture();
    filtered(f, kind === "removed" ? source : inner, "");
    await f.run("create");
    await f.run("check");
    if (kind === "retagged")
      Object.assign(f.children[2]!, { getTags: () => [] });
    else f.disk.set("/v/" + template, kind === "removed" ? inner : source);
    vi.clearAllMocks();
    const before = new Map(f.disk);
    await expect(f.run("save")).rejects.toThrow(/child|filter/i);
    expect(f.preview).not.toHaveBeenCalled();
    untouched(f, before);
  },
);
test("a genuinely new child after verification can export", async () => {
  const f = fixture();
  f.item.getNotes = () => [1];
  await f.run("create");
  await f.run("check");
  f.item.getNotes = () => [1, 2];
  await f.run("save");
  expect(f.disk.get(path)).toContain("Tagged child");
  expect(JSON.parse(state(f)[1]).children).toEqual(["NOTE", "TWO"]);
});

function embedded(f: Fixture) {
  child(f, html + '<img data-attachment-key="FILE0002">');
  const original = f.z.Items.getByLibraryAndKeyAsync;
  f.z.Items.getByLibraryAndKeyAsync = async (...args: unknown[]) => ({
    ...(await original()),
    parentID: 1,
    isFileAttachment: () => args[1] === "FILE0002",
    getFilePathAsync: async () => "/cache/two.png",
  });
  f.disk.set("/cache/two.png", "second");
}
test("included inline image cannot be silently stripped", async () => {
  const f = fixture();
  embedded(f);
  f.disk.set(
    "/v/" + template,
    inner.replace(
      "n.note | trim",
      'n.note | replace(r/!\\[\\[.*?\\]\\]/g, "")',
    ),
  );
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/dropped an attachment/);
  untouched(f, before);
});
test("nonregular second source fails before the first mutation", async () => {
  const f = fixture();
  embedded(f);
  const stat = f.io.stat;
  f.io.stat = async (p) => ({
    ...(await stat(p)),
    type: p === "/cache/two.png" ? "directory" : "regular",
  });
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/image/i);
  untouched(f, before);
});
test.each([
  "directory",
  "empty",
  "same size",
  "missing",
  "symlink",
  "parent",
  "new target",
  "new source",
  "source directory",
  "source link",
  "note parent",
])("revalidate %s at confirmation before any mutation", async (kind) => {
  const f = fixture();
  const create = kind === "note parent";
  if (!create) await f.run("create");
  f.fields.title = "Revised";
  const pending =
    kind === "new target" || kind.startsWith("source") || kind === "new source";
  if (pending) f.disk.delete(image);
  vi.clearAllMocks();
  let snapshot = new Map(f.disk);
  f.z.Prompt.confirm.mockImplementationOnce(() => {
    const stat = f.io.stat;
    if (kind === "directory" || kind === "source directory")
      f.io.stat = async (p) => ({
        ...(await stat(p)),
        type: p === (pending ? cache : image) ? "directory" : "regular",
      });
    if (kind === "empty") f.disk.set(image, "");
    if (kind === "missing") f.disk.delete(image);
    if (kind === "same size" || kind === "new target")
      f.disk.set(image, "other");
    if (kind === "new source") f.disk.set(cache, "other");
    if (kind === "symlink" || kind === "source link")
      f.z.File.pathToFile = (p) => ({
        isSymlink: () => p === (pending ? "/cache/library" : "/v/Pixels"),
      });
    if (kind === "parent" || create)
      f.disk.set(create ? "/v/Box" : "/v/Pixels", "occupied");
    snapshot = new Map(f.disk);
    return 0;
  });
  await expect(f.run(create ? "create" : "refresh")).rejects.toThrow();
  untouched(f, snapshot);
});
test.each([
  [undefined, 7, "image-8-x18-y25.png"],
  ["", 7, "image-8-x18-y25.png"],
  ["{{citekey}} - {{title}}", 7, "paper - Updated - Paper-8-x18-y25.png"],
  ["shot", 0, "shot-undefined-x18-y25.png"],
] as const)(
  "Zotero Integration prefix %s on PDF page index %i",
  async (prefix, pageIndex, expected) => {
    const f = fixture();
    f.disk.set(
      connector,
      settings(
        { ...format, imageBaseNameTemplate: prefix },
        { ...format, imageBaseNameTemplate: "wrong" },
      ),
    );
    const current = {
      key: "ANN12345",
      annotationType: "image",
      annotationPosition: "",
      loadDataType(type: string) {
        if (type === "annotationDeferred")
          this.annotationPosition = JSON.stringify({
            pageIndex,
            rects: [[17.5, 25.49, 40, 60]],
          });
      },
    };
    Object.assign(f.children[4]!, { getAnnotations: () => [current] });
    await f.run("create");
    const name = "Pixels/paper/" + expected;
    expect(f.disk.get(path)).toContain("![[" + name + "]]");
    expect(f.disk.get("/v/" + name)).toBe("image");
    // A second import by Zotero Integration copies the same source here.
    f.disk.set("/v/" + name, "image");
    child(f, html.replace("Bold", "Another edit"));
    await f.run("save");
    f.fields.title = "Updated: Paper";
    await f.run("refresh");
    expect(
      [...f.disk.keys()].filter(
        (p) => p.startsWith("/v/") && p.endsWith(".png"),
      ),
    ).toEqual(["/v/" + name]);
    expect(f.io.copy).toHaveBeenCalledOnce();
  },
);

test("image names use the PDF attachment and the latest first format on each operation", async () => {
  const f = fixture();
  const configure = (value: string) =>
    f.disk.set(
      connector,
      settings({
        ...format,
        imageOutputPathTemplate: "Figures/{{path | replace('/docs/', '')}}",
        imageBaseNameTemplate: value,
      }),
    );
  configure("first");
  await f.run("create");
  expect(f.disk.get(path)).toContain(
    "![[Figures/A B.pdf/first-3-x11-y22.png]]",
  );
  configure("second-{{citationKey}}");
  await f.run("refresh");
  expect(f.disk.get(path)).toContain(
    "![[Figures/A B.pdf/second-paper-3-x11-y22.png]]",
  );
  configure("third");
  child(f, html.replace("Bold", "Edited"));
  await f.run("save");
  expect(f.disk.get(path)).toContain(
    "![[Figures/A B.pdf/third-3-x11-y22.png]]",
  );
});

test("a PDF title in the configured image folder uses Zotero Integration filename cleanup", async () => {
  const f = fixture();
  f.disk.set(
    connector,
    settings({ ...format, imageOutputPathTemplate: "Figures/{{title}}/" }),
  );
  await f.run("create");
  expect(f.disk.get(path)).toContain(
    "![[Figures/Updated - Paper/image-3-x11-y22.png]]",
  );
});

test("the proposed coordinate name never replaces a different existing image", async () => {
  const f = fixture();
  f.disk.set(image, "other");
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/image.*image-3-x11-y22/i);
  untouched(f, before);
});

test("reuse the Zotero Integration image only after checking its source again at confirmation", async () => {
  const f = fixture();
  f.disk.set(image, "image");
  f.z.Prompt.confirm.mockImplementationOnce(() => {
    f.disk.set(cache, "other");
    return 0;
  });
  await expect(f.run("create")).rejects.toThrow();
  expect(f.disk.get(image)).toBe("image");
  expect(f.disk.has(path)).toBe(false);
  expect(f.io.copy).not.toHaveBeenCalled();
});

test.each([
  "../unsafe",
  "nested/name",
  ".hidden",
  "bad\\name",
  "a#b",
  "bad]]",
  " ",
  "{{unknown}}",
  42,
])("a bad image prefix %j blocks only included PDF images", async (prefix) => {
  const f = fixture();
  f.disk.set(connector, settings({ ...format, imageBaseNameTemplate: prefix }));
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/image base name/i);
  untouched(f, before);
  filtered(f, outer);
  await f.run("create");
  expect(f.disk.get(path)).toContain("Visible");
});

test.each(["blank", "malformed", "wrong PDF", "moved", "prefix", "collision"])(
  "reject %s annotation image metadata before publishing",
  async (kind) => {
    const f = fixture();
    const position = { pageIndex: 2, rects: [[11.3, 22.2, 33, 44]] };
    const first = {
      key: "ANN12345",
      annotationType: "image",
      annotationPosition: JSON.stringify(position),
    };
    if (kind === "blank") first.annotationPosition = "";
    if (kind === "malformed")
      first.annotationPosition = '{"pageIndex":-1,"rects":[[1,3]]}';
    if (kind === "wrong PDF")
      Object.assign(f.children[4]!, { key: "PDF22222" });
    const annotations = [first];
    if (kind === "collision") {
      annotations.push({ ...first, key: "ANN22222" });
      child(f, html + html.replaceAll("ANN12345", "ANN22222"));
    }
    Object.assign(f.children[4]!, { getAnnotations: () => annotations });
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      if (kind === "moved")
        first.annotationPosition = JSON.stringify({
          ...position,
          pageIndex: 8,
        });
      if (kind === "prefix")
        f.disk.set(
          connector,
          settings({ ...format, imageBaseNameTemplate: "new" }),
        );
      return 0;
    });
    await expect(f.run("create")).rejects.toThrow();
    expect(f.disk.has(path)).toBe(false);
    expect(f.io.copy).not.toHaveBeenCalled();
    expect(f.io.makeDirectory).not.toHaveBeenCalled();
  },
);

test("Zotero Integration linked citations use its configured prefix on check and save", async () => {
  const f = prior();
  f.disk.set(
    connector,
    settings({ ...format, imageBaseNameTemplate: "Figure-{{citekey}}" }),
  );
  const dest = "Pixels/paper/Figure-paper-8-x18-y25.png";
  f.disk.delete("/v/" + f.legacy);
  f.disk.set("/v/" + dest, "image");
  const old = f.doc(f.body.replace(f.legacy, dest));
  f.disk.set(path, old);
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  child(f, f.native.replace("Chart", "Corrected"));
  await f.run("save");
  expect(f.disk.get(path)).toBe(old.replace("Chart", "Corrected"));
  expect(f.io.copy).not.toHaveBeenCalled();
});

test("a stale embedded screenshot cannot substitute for a missing PDF cache", async () => {
  const f = prior();
  f.disk.delete(path);
  f.disk.delete(cache);
  f.image.annotationPosition = JSON.stringify({
    pageIndex: 7,
    rects: [[42, 50, 60, 70]],
  });
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/Missing image/);
  untouched(f, before);
});

test("a missing live PDF annotation cannot silently become a standalone attachment", async () => {
  const f = prior();
  f.disk.delete(path);
  Object.assign(f.children[4]!, { getAnnotations: () => [] });
  f.disk.set("/v/" + template, source);
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/annotation/i);
  untouched(f, before);
});

test("the template receives the same image filename, extension and path used for copying", async () => {
  const f = fixture();
  f.z.Annotations.getCacheImagePath = () => "/cache/library/ANN12345.jpg";
  f.disk.set("/cache/library/ANN12345.jpg", "photo");
  f.disk.set(
    "/v/" + template,
    source.replace(
      embed,
      "{{a.imageBaseName}} ({{a.imageExtension}}) " + embed,
    ),
  );
  await f.run("create");
  expect(f.disk.get(path)).toContain(
    "image-3-x11-y22.jpg (jpg) ![[Pixels/paper/image-3-x11-y22.jpg]]",
  );
  expect(f.disk.get("/v/Pixels/paper/image-3-x11-y22.jpg")).toBe("photo");
});

test("standalone pasted images keep attachment names without consulting the PDF prefix", async () => {
  const f = fixture();
  embedded(f);
  child(f, '<p>Photo</p><img data-attachment-key="FILE0002">');
  f.disk.set(
    connector,
    settings({ ...format, imageBaseNameTemplate: "../unsafe" }),
  );
  await f.run("create");
  expect(f.disk.get(path)).toContain("![[Pixels/paper/FILE0002.png]]");
  expect(f.disk.get("/v/Pixels/paper/FILE0002.png")).toBe("second");
});

test("an older Live Note key in a personal block cannot change new image destinations", async () => {
  const f = fixture();
  child(f, "<p>Reading</p>");
  await f.run("create");
  const old = "![[Pixels/paper/ANN12345.png]]";
  f.disk.set("/v/Pixels/paper/ANN12345.png", "different");
  f.disk.set(
    path,
    f.disk.get(path)!.replace("%% begin reflections %%", "$&" + old),
  );
  child(f, html);
  await f.run("save");
  expect(f.disk.get(path)).toContain("![[Pixels/paper/image-3-x11-y22.png]]");
  expect(retained(f.disk.get(path)!).get("reflections")).toContain(old);
  expect(f.disk.get("/v/Pixels/paper/ANN12345.png")).toBe("different");
});

test("an existing matching image is reused without copying", async () => {
  const f = fixture();
  f.disk.set(image, "image");
  await f.run("create");
  expect(f.disk.get(image)).toBe("image");
  expect(f.io.copy).not.toHaveBeenCalled();
});
test.each(["copied", "reused", "empty", "source", "parent", "note"])(
  "a %s swap after staging blocks commit without deleting unrelated bytes",
  async (kind) => {
    const f = fixture();
    if (kind === "reused") f.disk.set(image, "image");
    f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
      f.disk.set(p, kind === "note" ? "other" : text);
      if (kind === "parent") f.disk.set("/v/Pixels", "occupied");
      else if (kind !== "note")
        f.disk.set(
          kind === "source" ? cache : image,
          kind === "empty" ? "" : "other",
        );
    });
    await expect(f.run("create")).rejects.toThrow();
    expect(f.disk.has(path)).toBe(false);
    if (kind === "copied" || kind === "reused")
      expect(f.disk.get(image)).toBe("other");
    if (kind === "note") expect([...f.disk.values()]).toContain("other");
  },
);
test("significant outer spaces in configured destinations are never redirected", async () => {
  const f = fixture();
  f.disk.set(
    connector,
    settings({
      ...format,
      outputPathTemplate: " item-paper.md",
      imageOutputPathTemplate: " Art/",
    }),
  );
  await f.run("create");
  expect(
    [...f.disk.keys()].filter(
      (p) =>
        p.endsWith("item-paper.md") ||
        (p.startsWith("/v/") && p.endsWith(".png")),
    ),
  ).toEqual(["/v/ Art/image-3-x11-y22.png", "/v/ item-paper.md"]);
  expect(f.io.makeDirectory).not.toHaveBeenCalledWith(
    "/v/Art",
    expect.anything(),
  );
});

test.each(["check", "save", "refresh"] as const)(
  "changed or reordered persist names cannot authorize %s",
  async (action) => {
    for (const swapped of [false, true]) {
      const f = fixture();
      await f.run("create");
      const note = f.disk.get(path)!;
      f.disk.set(
        path,
        note.replaceAll(/reading_plan|reflections/g, (name) =>
          swapped
            ? name === "reading_plan"
              ? "reflections"
              : "reading_plan"
            : name + "_new",
        ),
      );
      vi.clearAllMocks();
      const before = new Map(f.disk);
      await expect(f.run(action)).rejects.toThrow(/marker/);
      blocked(f, before);
    }
  },
);

test("manual refresh cannot discard an existing pair before verification", async () => {
  const f = fixture();
  f.disk.set(path, matchingNote(personalLink, false));
  for (const replacement of [
    "",
    '{% persist "elsewhere" %}{% endpersist %}',
    '{% persist "first" %}{% endpersist %}{% persist "second" %}{% endpersist %}',
  ]) {
    f.disk.set(
      "/v/" + template,
      source.replace(
        '{% persist "reading_plan" %}{% endpersist %}',
        replacement,
      ),
    );
    const before = new Map(f.disk);
    await expect(f.run("refresh")).rejects.toThrow(/marker/);
    blocked(f, before);
  }
});

test("a length outside a filter cannot authorize hidden annotation output", async () => {
  const f = fixture();
  filtered(f, outer.replace(guard, "{{n.note | length}}" + guard));
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/filter/i);
  untouched(f, before);
});
test.each([1, 2, 3])(
  "manual refresh preserves %i named blocks with mixed endings",
  async (count) => {
    const f = fixture();
    const names = ["reflections", "custom", "additional"].slice(0, count);
    const layout = source.replace(
      '{% persist "reading_plan" %}{% endpersist %}',
      names
        .slice(1)
        .map((name) => '{% persist "' + name + '" %}{% endpersist %}')
        .join("\n"),
    );
    f.disk.set("/v/" + template, layout);
    await f.run("create");
    let saved = f.disk.get(path)!;
    for (const name of names)
      saved = saved.replace("%% begin " + name + " %%", "$&keep\r\nx\n");
    f.disk.set(path, saved);
    f.fields.title = "Revised";
    await f.run("refresh");
    expect(retained(f.disk.get(path)!)).toEqual(retained(saved));
    if (count === 2) {
      expect(state(f)).toBeDefined();
      await expect(f.run("save")).resolves.toMatch(/Verified/);
    } else {
      expect(state(f)).toBeUndefined();
      await expect(f.run("save")).rejects.toThrow(/marker/);
    }
  },
);

test("an excluded child gaining the only image cannot change an already verified note", async () => {
  const f = fixture();
  filtered(f, outer, "");
  await f.run("create");
  await f.run("check");
  filtered(f, outer, html);
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("save")).resolves.toMatch(/Verified/);
  untouched(f, before);
  expect(f.disk.has(image)).toBe(false);
  expect(f.preview.mock.calls.flat().join("")).not.toMatch(/ANN12345|Omitted/);
});

test("a late failure after a partial copy never deletes an unowned file", async () => {
  const f = fixture();
  embedded(f);
  f.io.copy.mockImplementation(async (from, to) => {
    if (from === cache) {
      f.disk.set(to, "image");
      return;
    }
    f.disk.set(to, "other");
    throw Error("copy failure");
  });
  await expect(f.run("create")).rejects.toThrow(/copy failure/);
  expect(f.disk.has(path)).toBe(false);
  expect(f.disk.has(image)).toBe(false);
  expect(f.disk.get("/v/Pixels/paper/FILE0002.png")).toBe("other");
});

test.each(["backticks", "tildes"])(
  "a fenced link (%s) cannot outrank a real filename match",
  async (kind) => {
    const f = fixture();
    await f.run("create");
    const text = f.disk.get(path)!;
    const link = text.match(/\[Open in Zotero\]\(.*?\)/)![0];
    const fence = kind === "backticks" ? "```" : "~~~";
    const example = text.replace(link, fence + "md\n" + link + "\n" + fence);
    const other = "/v/Box/item-example.md";
    f.disk.set(other, example);
    f.disk.set(path, text.replace(link, ""));
    await f.run("check");
    child(f, html.replace("Bold", "Changed"));
    await f.run("save");
    expect(f.disk.get(other)).toBe(example);
    expect(f.disk.get(path)).toContain("Changed");
  },
);
test("an array of citation keys cannot establish a fallback identity", async () => {
  const f = fixture();
  await f.run("create");
  const other = "/v/Box/tile-paper.md";
  f.disk.set(
    other,
    f.disk
      .get(path)!
      .replace(/\[Open in Zotero\]\(.*?\)/, "")
      .replace("title:", "citekey: [paper, other]\ntitle:"),
  );
  f.disk.delete(path);
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow();
  await expect(f.run("save")).rejects.toThrow();
  untouched(f, before);
});
test("child text cannot supply automatic boundaries to an unprotected template", async () => {
  const f = fixture();
  child(
    f,
    "<pre>%% begin reading_plan %%%% end reading_plan %%text%% begin reflections %%%% end reflections %%</pre>",
  );
  f.disk.set("/v/" + template, "{% for n in notes %}{{n.note}}{% endfor %}");
  f.item.getNotes = () => [1];
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow();
  untouched(f, before);
});
test.each(["literal", "changed loop", "reopen"])(
  "a replaced template (%s) cannot inherit prior authorization",
  async (kind) => {
    const prior = fixture();
    child(prior, "<p>First</p>");
    await prior.run("create");
    prior.fields.title = "Revised";
    await prior.run("refresh");
    const f = kind === "reopen" ? fixture() : prior;
    if (f !== prior) for (const [k, v] of prior.disk) f.disk.set(k, v);
    child(f, "<p>Edited</p>");
    f.disk.set(
      "/v/" + template,
      source.replace(
        /{% for n .*{% endfor %}/,
        kind === "literal"
          ? "Static"
          : "{% for n in notes %}New: {{n.note}}{% endfor %}",
      ),
    );
    vi.clearAllMocks();
    const before = new Map(f.disk);
    await expect(f.run("save")).rejects.toThrow(/template|filter/i);
    expect(f.preview).not.toHaveBeenCalled();
    untouched(f, before);
  },
);
test("YAML repair cannot change the captured bytes of a saved block", () => {
  const markers =
    '%% begin reflections %%\nsummary: "a "quoted" value"\n# %% end reflections %%';
  const previous = markers + "\n";
  const rendered = "---\n# " + markers + "\n---\nUpdated";
  expect(() => fullNote(rendered, previous)).toThrow();
});
test.each(["create", "refresh", "staging"])(
  "a duplicate introduced during %s stops replacement",
  async (kind) => {
    const f = fixture();
    if (kind === "refresh") {
      await f.run("create");
      f.fields.title = "Refresh";
    }
    const other = "/v/Box/item-duplicate.md";
    const duplicate =
      "[Open in Zotero](zotero://select/library/items/AB123456)";
    vi.clearAllMocks();
    if (kind === "staging")
      f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
        f.disk.set(p, text);
        f.disk.set(other, duplicate);
      });
    else
      f.z.Prompt.confirm.mockImplementationOnce(() => {
        f.disk.set(other, duplicate);
        return 0;
      });
    const before = new Map(f.disk).set(other, duplicate);
    await expect(
      f.run(kind === "refresh" ? "refresh" : "create"),
    ).rejects.toThrow(/match|duplicate|changed/i);
    if (kind !== "staging") untouched(f, before);
    else expect(f.disk).toEqual(before);
  },
);

test("a legacy body and child list can be checked before editing without rewriting state", async () => {
  const prior = fixture();
  filtered(prior, inner);
  await prior.run("create");
  prior.fields.title = "Revised";
  await prior.run("refresh");
  const f = fixture();
  filtered(f, inner);
  for (const [k, v] of prior.disk) f.disk.set(k, v);
  const [file, raw] = state(f);
  const { hash, children } = JSON.parse(raw);
  f.disk.set(file, JSON.stringify({ hash, children }));
  const before = new Map(f.disk);
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  untouched(f, before);
  child(f, "<p>Revised text</p>");
  await f.run("save");
  expect(f.disk.get(path)).toContain("Revised text");
  expect(JSON.parse(state(f)[1])).toMatchObject({
    children: ["NOTE"],
    template: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});

test("a new template with an unchanged body can establish a fresh comparison", async () => {
  const f = fixture();
  await f.run("create");
  f.disk.set("/v/" + template, "New header\n" + source);
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  child(f, html.replace("Bold", "Edited"));
  await f.run("save");
  expect(f.disk.get(path)).toContain("**Edited**");
  expect(f.disk.get(path)).not.toContain("New header");
});
test("a changed template requires review before replacing a matching old body", async () => {
  const f = fixture();
  await f.run("create");
  f.disk.set(
    "/v/" + template,
    source.replace("{{n.note}}", "Updated {{n.note}}"),
  );
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("save")).rejects.toThrow(/template/);
  untouched(f, before);
  await f.run("refresh");
  expect(f.disk.get(path)).toContain("Updated ## Sample");
  await expect(f.run("check")).resolves.toMatch(/Verified/);
});

test("an excluded child is absent from the proposal offered for an actual conflict", async () => {
  const f = fixture();
  filtered(f, outer);
  await f.run("create");
  f.disk.set(path, f.disk.get(path)!.replace("Visible", "External"));
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("save")).rejects.toThrow(/External edit/);
  expect(f.preview).toHaveBeenCalledExactlyOnceWith("\nVisible\n\n\n");
  untouched(f, before);
});

test("a matching legacy import can recover from an overstated child list without writing", async () => {
  const old = fixture();
  filtered(old, inner);
  await old.run("create");
  old.fields.title = "Revised";
  await old.run("refresh");
  const f = fixture();
  filtered(f, inner);
  for (const [k, v] of old.disk) f.disk.set(k, v);
  const [p, raw] = state(f);
  f.disk.set(
    p,
    JSON.stringify({ hash: JSON.parse(raw).hash, children: ["NOTE", "TWO"] }),
  );
  const before = new Map(f.disk);
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  untouched(f, before);
  child(f, "<p>Changed</p>");
  await f.run("save");
  expect(JSON.parse(state(f)[1]).children).toEqual(["NOTE"]);
  expect(f.disk.get(path)).not.toMatch(/Omitted|ANN12345/);
});

const redact = String.raw`n.note | replace(r/STARTCUT[\s\S]*?ENDCUT/g, "") | trim`;
const layouts = [
  ["global", source.replace("{{n.note}}", "{{" + redact + "}}")],
  ["nested", inner.replace("n.note | trim", redact)],
] as const;
const cut = "<p>STARTCUT</p>" + html + "<p>ENDCUT</p>";
function second(f: Fixture, body: string, hide = false) {
  Object.assign(f.children[2]!, {
    getNote: () => body,
    getTags: () => (hide ? [{ tag: "orange" }] : []),
  });
}
function blocked(f: Fixture, before: Map<string, string>) {
  untouched(f, before);
  expect(f.preview).not.toHaveBeenCalled();
  expect(f.z.Prompt.confirm).not.toHaveBeenCalled();
}

test.each(layouts)(
  "%s redaction requires actual text and ownership before exporting",
  async (_, layout) => {
    for (const action of ["create", "refresh", "check", "save"] as const) {
      const f = fixture();
      f.disk.set("/v/" + template, layout);
      child(f, "<p>Visible</p>");
      second(f, "<p>Initially visible</p>");
      if (action !== "create") await f.run("create");
      second(f, cut);
      vi.clearAllMocks();
      const before = new Map(f.disk);
      await expect(f.run(action), action).rejects.toThrow(/filter/i);
      blocked(f, before);
    }
  },
);
test.each(layouts)(
  "%s redaction cannot publish a concealed annotation beside visible prose",
  async (_, layout) => {
    const f = fixture();
    f.disk.set("/v/" + template, layout);
    second(f, "<p>Visible</p>" + cut);
    child(f, "<p>One</p>");
    const before = new Map(f.disk);
    await expect(f.run("create")).rejects.toThrow(/filter/i);
    blocked(f, before);
  },
);
test.each(layouts)(
  "%s partially filtered text keeps visible content and a genuinely shared image",
  async (_, layout) => {
    const f = fixture();
    f.disk.set("/v/" + template, layout);
    second(f, "<p>Visible</p>" + cut);
    await f.run("create");
    expect(f.io.copy).toHaveBeenCalledOnce();
    expect(f.disk.get(path)).toContain("Visible");
    expect(f.disk.get(path)).not.toMatch(/STARTCUT|ENDCUT/);
    expect(f.disk.get(image)).toBe("image");
  },
);

function emptyImport(f: Fixture, mixed: boolean) {
  child(f, "<p></p>");
  f.item.getNotes = () => (mixed ? [1, 2] : [1]);
  f.disk.set(
    path,
    "[Open in Zotero](zotero://select/library/items/AB123456)\n%% begin reading_plan %%%% end reading_plan %%\n" +
      (mixed ? "Tagged child\n\n" : "") +
      "\n%% begin reflections %%%% end reflections %%",
  );
}
test.each([false, true])(
  "blank child beside nonempty sibling = %s verifies read-only and saves first text",
  async (mixed) => {
    const f = fixture();
    emptyImport(f, mixed);
    const before = new Map(f.disk);
    await expect(f.run("check")).resolves.toMatch(/Verified/);
    untouched(f, before);
    child(f, "<p>First change</p>");
    await expect(f.run("save")).resolves.toMatch(/Exported/);
    expect(f.disk.get(path)).toContain("First change");
    expect(JSON.parse(state(f)[1]).children).toEqual(
      mixed ? ["NOTE", "TWO"] : ["NOTE"],
    );
  },
);

test("a blank conditional read cannot authorize later disclosure", async () => {
  const f = fixture();
  emptyImport(f, false);
  f.disk.set(
    "/v/" + template,
    source.replace("{{n.note}}", "{% set x = n.note %}"),
  );
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow(/filter/i);
  blocked(f, before);
});

function roles(f: Fixture, swap: boolean) {
  f.disk.set("/v/" + template, outer);
  child(f, "<p>Same</p>");
  Object.assign(f.children[1]!, {
    getTags: () => (swap ? [{ tag: "orange" }] : []),
  });
  second(f, "<p>Same</p>", !swap);
}
test.each(["check", "save", "refresh"] as const)(
  "identical text cannot transfer ownership via %s or after reopening",
  async (action) => {
    for (const phase of ["live", "created", "persisted"]) {
      const old = fixture();
      roles(old, false);
      await old.run("create");
      if (phase === "persisted") {
        old.fields.title = "Revised";
        await old.run("refresh");
      }
      const f = phase === "live" ? old : fixture();
      if (f !== old) for (const [k, v] of old.disk) f.disk.set(k, v);
      roles(f, true);
      vi.clearAllMocks();
      const before = new Map(f.disk);
      await expect(f.run(action), phase).rejects.toThrow(/child|filter/i);
      second(f, "<p>Distinct change</p>" + html);
      await expect(f.run("save"), phase).rejects.toThrow(/child|filter/i);
      blocked(f, before);
    }
  },
);
test("a newly visible empty owner cannot become verified through an identical check", async () => {
  const f = fixture();
  roles(f, false);
  await f.run("create");
  second(f, "<p></p>");
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow(/child|filter/i);
  second(f, "<p>Distinct</p>");
  await expect(f.run("save")).rejects.toThrow(/child|filter/i);
  blocked(f, before);
});
test.each([false, true])(
  "a retained manual block cannot supply an image embed (old copy = %s)",
  async (saved) => {
    const f = fixture();
    const manual = source
      .replace(
        "{% for a in annotations %}",
        '{% persist "custom" %}{% for a in annotations %}',
      )
      .replace(
        '{% persist "reflections" %}',
        '{% endpersist %}{% persist "reflections" %}',
      );
    f.disk.set("/v/" + template, manual);
    child(f, "<p>Old</p>");
    await f.run("create");
    if (saved)
      f.disk.set(
        path,
        f.disk
          .get(path)!
          .replace("%% begin custom %%", "$&![[Pixels/paper/image-3-x11-y22.png]]"),
      );
    child(f, html);
    vi.clearAllMocks();
    const before = new Map(f.disk);
    await expect(f.run("refresh")).rejects.toThrow(/annotation|embed|image/i);
    blocked(f, before);
  },
);

test("a quoted tilde line in top-level code cannot redirect the next save", async () => {
  const f = fixture();
  await f.run("create");
  const link = "[Open in Zotero](zotero://select/library/items/AB123456)";
  const real = f.disk.get(path)!;
  const sample = real.replace(link, "~~~md\n> ~~~\n" + link + "\n~~~");
  const other = "/v/Box/item-example.md";
  f.disk.set(other, sample);
  f.disk.set(path, real.replace(link, ""));
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await f.run("check");
  untouched(f, before);
  child(f, html.replace("Bold", "New"));
  await f.run("save");
  expect(f.disk.get(other)).toBe(sample);
  expect(f.disk.get(path)).toContain("**New**");
});
test("a same-line code span cannot hide a different qualified target", async () => {
  const f = fixture();
  await f.run("create");
  f.disk.set(
    path,
    f.disk
      .get(path)!
      .replace("[Open in Zotero]", "```sample```\n[Open in Zotero]")
      .replace("/library/items/", "/groups/45/items/"),
  );
  vi.clearAllMocks();
  const before = new Map(f.disk);
  for (const op of ["check", "save", "refresh", "open"] as const)
    await expect(f.run(op)).rejects.toThrow(/library|match/i);
  blocked(f, before);
  expect(f.z.launchURL).not.toHaveBeenCalled();
});

test("redacting an entire plain child still fails under a conditional heading", async () => {
  const f = fixture();
  f.disk.set(
    "/v/" + template,
    layouts[0][1].replace(
      "{{" + redact + "}}",
      "{% if n.note %}Entry {{" + redact + "}}{% endif %}",
    ),
  );
  child(f, "<p>One</p>");
  second(f, "<p>STARTCUT suppressed ENDCUT</p>");
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/filter/i);
  blocked(f, before);
});
test("partial redaction of plain text preserves the selected owner's visible content", async () => {
  const f = fixture();
  f.disk.set("/v/" + template, layouts[0][1]);
  second(f, "<p>STARTCUT suppressed ENDCUT</p><p>Still visible</p>");
  await f.run("create");
  expect(f.disk.get(path)).toContain("Still visible");
  expect(f.disk.get(path)).not.toContain("suppressed");
  expect(JSON.parse(state(f)[1]).children).toEqual(["NOTE", "TWO"]);
});
test("a dropped embed stops check and save before a recovery proposal", async () => {
  const f = fixture();
  f.disk.set("/v/" + template, loop("{{n.note}}"));
  child(f, "<p>Initial</p>");
  await f.run("create");
  child(f, html);
  vi.clearAllMocks();
  const before = new Map(f.disk);
  for (const action of ["check", "save"] as const)
    await expect(f.run(action)).rejects.toThrow(/annotation/);
  blocked(f, before);
});
test("legacy recovery cannot ratify a new key in an identical body", async () => {
  const f = fixture();
  roles(f, false);
  await f.run("create");
  const [file, raw] = state(f);
  const { hash, children } = JSON.parse(raw);
  const copy = fixture();
  for (const [k, v] of f.disk) copy.disk.set(k, v);
  copy.disk.set(file, JSON.stringify({ hash, children }));
  roles(copy, true);
  const before = new Map(copy.disk);
  await expect(copy.run("check")).rejects.toThrow(/child|filter/i);
  blocked(copy, before);
});
test("a now-empty verified owner cannot be silently replaced by a blank slot", async () => {
  const f = fixture();
  await f.run("create");
  child(f, "<p></p>");
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow(/child/i);
  blocked(f, before);
});

test("an unseen blank cannot claim ownership on a cold read of saved keys", async () => {
  const old = fixture();
  roles(old, false);
  await old.run("create");
  const f = fixture();
  roles(f, false);
  for (const [k, v] of old.disk) f.disk.set(k, v);
  second(f, "<p></p>");
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow(/child|filter/i);
  second(f, "<p>Now visible</p>");
  await expect(f.run("save")).rejects.toThrow(/child|filter/i);
  blocked(f, before);
});

const personalLink = "[Open in Zotero](zotero://select/library/items/AB123456)";
const groupLink = personalLink
  .replace("library", "groups/222")
  .replace("AB123456", "ZX987654");
const reference = (link: string) => "> [!info] Reference\n> " + link;
const afterList = "- Example\n\n  ~~~md\n  Code\n    ~~~\n\n";
const sibling = "/v/Box/tile-other.md";
function freshDisk(from: Fixture) {
  const f = fixture();
  for (const [p, v] of from.disk) f.disk.set(p, v);
  return f;
}
function matchingNote(header: string, blank: boolean) {
  return (
    header +
    "\n\n%% begin reading_plan %%%% end reading_plan %%\n" +
    (blank ? "" : "Initial\n\n") +
    "\n%% begin reflections %%%% end reflections %%"
  );
}
test.each([false, true])(
  "list continuation fences cannot redirect first or cold save (blank = %s)",
  async (blank) => {
    const f = fixture();
    f.item.getNotes = () => [1];
    child(f, blank ? "<p></p>" : "<p>Initial</p>");
    f.disk.set(path, matchingNote("Real", blank));
    const sample = matchingNote(
      "- Example\n\n    ~~~md\n    " + personalLink + "\n    ~~~",
      blank,
    );
    f.disk.set(sibling, sample);
    await expect(f.run("check")).resolves.toMatch(/item-paper/);
    child(f, "<p>First edit</p>");
    await f.run("save");
    const g = freshDisk(f);
    g.item.getNotes = () => [1];
    child(g, "<p>Cold edit</p>");
    await g.run("save");
    for (const h of [f, g]) {
      expect(h.disk.get(sibling)).toBe(sample);
      expect(h.io.move.mock.calls.map(([, to]) => to)).toEqual([path]);
    }
    expect(g.disk.get(path)).toContain("Cold edit");
  },
);
test.each([false, true])(
  "a group callout following a list blocks personal fallback (blank = %s)",
  async (blank) => {
    const f = fixture();
    f.item.getNotes = () => [1];
    child(f, blank ? "<p></p>" : "<p>Initial</p>");
    f.disk.set(path, matchingNote(afterList + reference(groupLink), blank));
    const before = new Map(f.disk);
    for (const action of ["check", "open", "refresh", "save"] as const)
      await expect(f.run(action)).rejects.toThrow(/library/);
    child(f, "<p>New text</p>");
    await expect(f.run("save")).rejects.toThrow(/library/);
    const g = freshDisk(f);
    g.item.getNotes = () => [1];
    child(g, "<p>Cold</p>");
    await expect(g.run("save")).rejects.toThrow(/library/);
    blocked(f, before);
    blocked(g, before);
  },
);
test.each(["", afterList])(
  "qualified callouts take precedence after %j for refresh and cold save",
  async (lead) => {
    const f = fixture();
    f.item.getNotes = () => [1];
    child(f, "<p>Initial</p>");
    const other = matchingNote(lead + reference(groupLink), false);
    f.disk.set(path, other);
    f.disk.set(sibling, matchingNote(lead + reference(personalLink), false));
    await expect(f.run("check")).resolves.toMatch(/tile-other/);
    await f.run("refresh");
    const g = freshDisk(f);
    g.item.getNotes = () => [1];
    child(g, "<p>Cold</p>");
    await g.run("save");
    expect(g.disk.get(sibling)).toContain("Cold");
    expect(g.disk.get(path)).toBe(other);
  },
);
test.each(["create", "refresh"] as const)(
  "a matching callout after a list added during %s confirmation stops all mutations",
  async (action) => {
    const f = fixture();
    if (action === "refresh") {
      await f.run("create");
      f.fields.title = "Revised";
    }
    vi.clearAllMocks();
    const other = matchingNote(afterList + reference(personalLink), true);
    const before = new Map(f.disk).set(sibling, other);
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      f.disk.set(sibling, other);
      return 0;
    });
    await expect(f.run(action)).rejects.toThrow(/match|changed/i);
    expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
    untouched(f, before);
  },
);
test.each(["before", "after", "success"])(
  "same-path recreation protects new owners on state failure (%s)",
  async (phase) => {
    const f = fixture();
    roles(f, true);
    await f.run("create");
    const [file, old] = state(f);
    expect(JSON.parse(old).children).toEqual(["TWO"]);
    const first = f.disk.get(path)!.split("%% Import Date")[0];
    f.disk.delete(path);
    roles(f, false);
    vi.clearAllMocks();
    const write = f.io.writeUTF8.getMockImplementation()!;
    f.io.writeUTF8.mockImplementation(async (p, s) => {
      if (phase === "before" && p === file + ".pending")
        throw Error("before move");
      if (phase === "after" && p === file && f.disk.has(path))
        throw Error("after move");
      await write(p, s);
    });
    if (phase === "success") await f.run("create");
    else await expect(f.run("create")).rejects.toThrow();
    if (phase === "before") {
      expect(f.io.move).not.toHaveBeenCalled();
      expect(f.disk.has(path)).toBe(false);
      expect(f.disk.get(file)).toBe(old);
      return;
    }
    expect(f.disk.get(path)!.split("%% Import Date")[0]).toBe(first);
    expect(f.disk.has(file + ".pending")).toBe(phase === "after");
    if (phase === "success")
      expect(JSON.parse(f.disk.get(file)!).children).toEqual(["NOTE"]);
    vi.clearAllMocks();
    for (const h of [f, freshDisk(f)]) {
      const before = new Map(h.disk);
      roles(h, true);
      await expect(h.run("check")).rejects.toThrow();
      second(h, "<p>Former owner</p>");
      await expect(h.run("save")).rejects.toThrow();
      blocked(h, before);
    }
  },
);

test("an interrupted ownership guard never overwrites or clears another pending record", async () => {
  const f = fixture();
  roles(f, true);
  await f.run("create");
  const [file] = state(f);
  f.disk.delete(path);
  roles(f, false);
  vi.clearAllMocks();
  f.disk.set(file + ".pending", "existing");
  const before = new Map(f.disk);
  await expect(f.run("create")).rejects.toThrow(/interrupted/i);
  blocked(f, before);
});
test("a competing marker during staging cancels publication and survives cleanup", async () => {
  const f = fixture();
  roles(f, true);
  await f.run("create");
  const [file] = state(f);
  f.disk.delete(path);
  roles(f, false);
  vi.clearAllMocks();
  f.io.writeUTF8.mockImplementation(async (p, v) => {
    f.disk.set(p, p === file + ".pending" ? "other" : v);
  });
  await expect(f.run("create")).rejects.toThrow(/interrupted/i);
  expect(f.io.move).not.toHaveBeenCalled();
  expect(f.disk.has(path)).toBe(false);
  expect(f.disk.get(file + ".pending")).toBe("other");
  expect([...f.disk.keys()].some((p) => p.includes(".zon-tmp-"))).toBe(false);
});

test.each([
  ["empty marker", "-\n    ~~~md\n  " + personalLink + "\n    ~~~"],
  ["empty sibling", "- Example\n-\n    ~~~md\n  " + personalLink + "\n    ~~~"],
  ["thematic break", "* * *\n\n    " + personalLink],
  ["quoted break", "> * * *\n>\n>     " + personalLink],
  ["empty list then blank", "-\n\n    " + personalLink],
])(
  "%s keeps an indented example out of first and cold saves",
  async (_, header) => {
    const real = "/v/@paper.md";
    for (const [custom, other] of [
      [false, "/v/@actual.md"],
      [true, "/v/@actual.md"],
      [true, "/v/actual.md"],
    ] as const) {
      const bind = (f: Fixture) => {
        const get = f.z.Prefs.get;
        f.z.Prefs.get = (k) =>
          k === "mdbc.filefilterstrategy" && !custom
            ? undefined
            : k === "mdbc.filepattern"
              ? "^@?(.+)\\.md$"
              : get(k);
        f.item.getNotes = () => [1];
      };
      const f = fixture();
      bind(f);
      child(f, "<p>Initial</p>");
      const sample = matchingNote(header, false);
      f.disk.set(real, matchingNote("Real", false));
      f.disk.set(other, sample);
      const before = new Map(f.disk);
      await expect(f.run("check")).resolves.toMatch(/@paper/);
      untouched(f, before);
      child(f, "<p>First</p>");
      await f.run("save");
      const g = freshDisk(f);
      bind(g);
      child(g, "<p>Cold</p>");
      await g.run("save");
      for (const h of [f, g]) {
        expect(h.io.move.mock.calls.map(([, to]) => to)).toEqual([real]);
        expect(h.disk.get(other)).toBe(sample);
      }
      expect(f.disk.get(real)).toContain("First");
      expect(g.disk.get(real)).toContain("Cold");
    }
  },
);

// The generated areas deliberately match. Only the metadata can distinguish
// the destinations, both before and after reloading the profile state.
const identityCases = [
  ["paragraph continuation", "Source\n    LINK", true],
  ["quoted continuation", "> [!info] Reference\n>     LINK", true],
  ["bullet continuation", "- Source\n      LINK", true],
  ["lazy continuation", "- Source\ncontinued\n\n    LINK", true],
  ["resumed list", "- Source\n\n    LINK", true],
  ["nested paragraph", "> 1. Source\n>        LINK", true],
  ["indented code", "Source\n\n    LINK", false],
  ["relative code", "- Source\n\n      LINK", false],
  ["ordered marker in prose", "Source\n2. Detail\n\n    LINK", false],
  [
    "quoted Setext heading",
    "> Heading\n> -\n>   ~~~md\n> LINK\n>   ~~~",
    false,
  ],
  ["quoted number", "> Part\n> 2. Detail\n>    ~~~md\n> LINK\n>   ~~~", false],
  ["new quote", "- Source\n  > ~~~md\n\n  > LINK", true],
  [
    "new quote fence",
    "- Source\n  > ~~~md\n\n  > ~~~\n  > LINK\n  > ~~~",
    false,
  ],
  ["continued quote", "- Source\n  > ~~~md\n  >\n  > LINK", false],
  ["padded blank", "- Source\n  > ~~~md\n  \n  > LINK", true],
  [
    "quoted blank then closer",
    "- Source\n  > ~~~md\n  >\n  > ~~~\n  > LINK",
    true,
  ],
  ["YAML alias", "---\naliases: ['LINK']\n---\nSource", false],
  ["inline example", "See `sample\nLINK`", false],
  ["HTML comment", "<!-- LINK -->", false],
] as const;

function identityFixture(previous?: Fixture) {
  const f = previous ? freshDisk(previous) : fixture();
  const libraries = [
    { libraryID: 1, libraryType: "user" },
    { libraryID: 2, libraryType: "group", groupID: 222 },
  ];
  Object.assign(f.z.Libraries, {
    getAll: () => libraries,
    get: (id: number) => libraries[id - 1],
  });
  Object.assign(f.children, {
    100: f.item,
    101: {
      ...f.item,
      id: 101,
      key: "ZX987654",
      libraryID: 2,
      getField: () => "other",
    },
  });
  Object.assign(f.z.Items, { getAll: async (id: number) => [99 + id] });
  f.item.getNotes = () => [1];
  child(f, "<p>Initial</p>");
  return f;
}

test.each(identityCases)(
  "%s selects the same item on check, first save and cold save",
  async (_, layout, qualified) => {
    const f = identityFixture();
    const headers = new Map([
      [path, "Fallback"],
      [sibling, layout.replace("LINK", personalLink)],
    ]);
    for (const [p, header] of headers)
      f.disk.set(p, matchingNote(header, false));
    const target = qualified ? sibling : path;
    const before = new Map(f.disk);
    await expect(f.run("check")).resolves.toContain(target.split("/").pop());
    untouched(f, before);
    expect(f.preview).toHaveBeenCalledWith("\nInitial\n\n\n");
    async function save(h: Fixture, value: string) {
      child(h, "<p>" + value + "</p>");
      await h.run("save");
      expect(h.io.move.mock.calls.map(([, to]) => to)).toEqual([target]);
      for (const [p, header] of headers)
        expect(h.disk.get(p)).toBe(
          matchingNote(header, false).replace(
            "Initial",
            p === target ? value : "Initial",
          ),
        );
    }
    await save(f, "First");
    await save(identityFixture(f), "Cold");
  },
);
test.each(identityCases.filter(([, , real]) => real))(
  "%s prevents cross-library fallback and duplicate creation",
  async (_, layout) => {
    const f = identityFixture();
    f.disk.set(path, matchingNote(layout.replace("LINK", groupLink), false));
    const before = new Map(f.disk);
    for (const action of ["check", "open", "refresh"] as const)
      await expect(f.run(action)).rejects.toThrow(/library/);
    for (const h of [f, identityFixture(f)]) {
      child(h, "<p>Change</p>");
      await expect(h.run("save")).rejects.toThrow(/library/);
      blocked(h, before);
    }
    const g = identityFixture();
    const existing = matchingNote(layout.replace("LINK", personalLink), false);
    const unchanged = new Map(g.disk).set(sibling, existing);
    g.z.Prompt.confirm.mockImplementationOnce(() => {
      g.disk.set(sibling, existing);
      return 0;
    });
    await expect(g.run("create")).rejects.toThrow(/match|changed/i);
    expect(g.z.Prompt.confirm).toHaveBeenCalledOnce();
    expect(g.preview).not.toHaveBeenCalled();
    untouched(g, unchanged);
  },
);
test.each([
  "[Alias](zotero://select/library/items/AB123456)",
  "[Open in Zotero][item]\n\n[item]: zotero://select/library/items/AB123456",
  personalLink.replace("in Zotero", "in   Zotero"),
  personalLink + "\n" + groupLink,
  "~~~\n" + personalLink,
])(
  "uncertain sibling %j stops matching before preview or creation",
  async (header) => {
    for (const fallback of [false, true]) {
      const f = identityFixture();
      f.disk.set(sibling, matchingNote(header, false));
      if (fallback) f.disk.set(path, matchingNote("Fallback", false));
      const before = new Map(f.disk);
      for (const action of ["check", "create", "refresh", "save"] as const)
        await expect(f.run(action)).rejects.toThrow(/library|multiple/i);
      blocked(f, before);
    }
  },
);

const webItem = "https://example[.]org/items/([A-Z0-9]{8})";
const definitions = [
  ["unused encoded URL", "[src]: https&#58;//example.org/items/KEY", webItem],
  [
    "repeated wrapped URL",
    "> [a b]: /first\n> [A  B]:\n>   <https\\://example.org/items/KEY>",
    webItem,
  ],
  [
    "entity in HTML scheme",
    'See <a href="https&#58;//example.org/items/KEY">source</a>',
    webItem,
  ],
  [
    "HTML block resolver",
    "<div>\n<a title='>' HREF='https://example.org/?source=zotero&amp;item=KEY'>source</a>\n</div>",
    "source=zotero&item=([A-Z0-9]{8})",
  ],
  [
    "linked field",
    "Item ID: [KEY](https://example.org/items/KEY)",
    String.raw`Item ID: \[([A-Z0-9]{8})\]\(https://example[.]org/items/\1\)`,
  ],
  ["encoded selection", "[src]: zotero://%73elect/URI", ""],
  [
    "wrapped HTML resolver",
    '<a href="https://example.org/open?source=zotero%20desktop&amp;\nitem=KEY">Source</a>',
    "https://example[.]org/open[?]source=zotero%20desktop&item=([A-Z0-9]{8})",
  ],
  [
    "tab in HTML resolver",
    '<a href="https://example.org/open?source=zotero%20desktop&amp;&#9;item=KEY">Source</a>',
    "https://example[.]org/open[?]source=zotero%20desktop&item=([A-Z0-9]{8})",
  ],
] as const;
const headerIdentities = [
  ["YAML item", "---\nidentifier: KEY\n---\nSource", "identifier: ([A-Z0-9]+)"],
  ["YAML URI", "---\nzotero: URI\n---\nSource", ""],
  ["repeated definition", "[src]: https://example.org\n[src]: URI", ""],
  [
    "used repeated definition",
    "[Source][src]\n\n[src]: https://example.org\n[SRC]: <URI>",
    "",
  ],
  [
    "plain key before link",
    "identifier: KEY [docs](https://example.org)",
    "identifier: ([A-Z0-9]+)",
  ],
  [
    "plain key between links",
    "[first](https://example.org) identifier: KEY [last](/docs)",
    "identifier: ([A-Z0-9]+)",
  ],
  [
    "disjoint callout and wiki brackets",
    "> [!info] Metadata\n> identifier: KEY\n> See [[Methods]]",
    "identifier: ([A-Z0-9]+)",
  ],
] as const;
const literalIdentities = [
  ...headerIdentities,
  [
    "callout anchor",
    '> [!info] Reference\n> <a href="URI">Open in Zotero</a>',
    "",
  ],
  ["inline anchor", 'Source <a href="URI">Open in Zotero</a>', ""],
  ["standalone anchor", '<a href="URI">Source</a>', ""],
  ["block anchor", '<div>\n<a href="URI">Source</a>\n</div>', ""],
  ["conflicting anchor", 'LINK\n<a href="URI">Source</a>', ""],
  ["heading", "## Item ID: KEY", "## Item ID: ([A-Z0-9]+)"],
  ["strong", "**identifier:** KEY", "[*][*]identifier:[*][*] ([A-Z0-9]+)"],
  ["plain", "identifier: KEY", "identifier: ([A-Z0-9]+)"],
] as const;
function literalFixture(group: boolean, pattern: string, previous?: Fixture) {
  const f = identityFixture(previous);
  if (group) {
    f.item.libraryID = 2;
    f.item.key = "ZX987654";
    Object.assign(f.children[101]!, { libraryID: 1, key: "AB123456" });
  }
  const get = f.z.Prefs.get;
  if (pattern)
    f.z.Prefs.get = (k) =>
      k === "mdbc.matchstrategy"
        ? "zotitemkey"
        : k === "mdbc.zotkeyregexp"
          ? pattern
          : get(k);
  return f;
}
function literalHeader(layout: string, group: boolean) {
  const link = group ? groupLink : personalLink;
  return layout
    .replace(
      "%73elect/URI",
      "%73elect/" + link.split("/select/")[1].slice(0, -1),
    )
    .replace("URI", link.slice(link.indexOf("(") + 1, -1))
    .replaceAll("KEY", group ? "ZX987654" : "AB123456")
    .replace("LINK", group ? personalLink : groupLink);
}

test.each([...literalIdentities, ...definitions])(
  "%s conflict stops filename or YAML fallback in both libraries",
  async (_, layout, pattern) => {
    for (const group of [false, true])
      for (const blank of [false, true]) {
        const init = (from?: Fixture) => literalFixture(group, pattern, from);
        const f = init();
        if (blank) child(f, "<p></p>");
        const header = layout.startsWith("---")
          ? literalHeader(layout, !group).replace("---", "---\ncitekey: paper")
          : (pattern ? "---\ncitekey: paper\n---\n" : "") +
            literalHeader(layout, !group);
        f.disk.set(path, matchingNote(header, blank));
        f.disk.set(sibling, matchingNote("Unrelated", blank));
        const before = new Map(f.disk);
        for (const action of ["check", "open", "refresh"] as const)
          await expect(f.run(action)).rejects.toThrow(/library/);
        expect(f.z.launchURL).not.toHaveBeenCalled();
        child(f, "<p>First</p>");
        await expect(f.run("save")).rejects.toThrow(/library/);
        blocked(f, before);
        const cold = init(f);
        child(cold, "<p>Cold</p>");
        await expect(cold.run("save")).rejects.toThrow(/library/);
        blocked(cold, before);
      }
  },
);
test.each([...literalIdentities, ...definitions])(
  "%s in a second file during confirmation prevents publication",
  async (_, layout, pattern) => {
    for (const group of [false, true])
      for (const action of ["create", "refresh"] as const) {
        const f = literalFixture(group, pattern);
        if (action === "refresh") {
          f.disk.set(
            path,
            matchingNote(
              pattern
                ? "---\ncitekey: paper\n---\nSource"
                : group
                  ? groupLink
                  : personalLink,
              false,
            ),
          );
        }
        const other = matchingNote(literalHeader(layout, group), false);
        const before = new Map(f.disk).set(sibling, other);
        f.z.Prompt.confirm.mockImplementationOnce(() => {
          f.disk.set(sibling, other);
          return 0;
        });
        await expect(f.run(action)).rejects.toThrow(/library|changed|match/i);
        expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
        expect(f.preview).not.toHaveBeenCalled();
        untouched(f, before);
      }
  },
);
test.each(["YAML", "paragraph"])(
  "a conflicting web source elsewhere in the header (%s) blocks the configured key",
  async (where) => {
    for (const group of [false, true]) {
      const init = (from?: Fixture) =>
        literalFixture(group, "identifier: ([A-Z0-9]+)", from);
      const f = init();
      const url = group
        ? webAddress("7")
        : "https://www.zotero.org/groups/222/items/ZX987654";
      const field = "identifier: " + f.item.key + " [docs](/docs)";
      const header =
        where === "YAML"
          ? "---\nsource: " + url + "\n---\n" + field
          : field + "\n\n[other](" + url + ")";
      f.disk.set(sibling, matchingNote(header, false));
      const before = new Map(f.disk);
      await expect(f.run("check")).rejects.toThrow(/library/);
      child(f, "<p>Edited</p>");
      await expect(f.run("save")).rejects.toThrow(/library/);
      await expect(f.run("refresh")).rejects.toThrow(/library/);
      blocked(f, before);
      const cold = init(f);
      child(cold, "<p>Cold</p>");
      await expect(cold.run("save")).rejects.toThrow(/library/);
      blocked(cold, before);
    }
  },
);

test.each([
  "%%\n\nidentifier: KEY\n\n%%",
  "$identifier: KEY$",
  "%%\n\nidentifier: KEY [docs](/docs)\n\n%%",
  "$identifier: KEY$ [docs](/docs)",
  "$$\n\nidentifier: KEY [docs](/docs)\n\n$$",
  "[outer [inner] identifier: KEY][missing]",
  "[outer \\] identifier: KEY][missing]",
  "> [!info] Metadata\n> **identifier: KEY**\n> See [[Methods]]",
  "[identifier: KEY](https://example.org)",
  "[identifier: KEY][missing]",
  "[[Page|identifier: KEY]] [docs](/docs)",
  "identifier: KEY [docs][missing] [more](/more)",
  "identifier: KEY [docs][ref]\n\n[ref]: /docs",
  "`identifier: KEY` [docs](/docs)",
  "**identifier: KEY** [docs](/docs)",
  '[docs](/docs "identifier: KEY")',
  "identifier: KEY [identifier: KEY](/docs)",
  "identifier: KEY [other](zotero://select/groups/99/items/KEY)",
  "identifier: KEY [other](https://www.zotero.org/users/9/items/OTHER123)",
  "identifier: KEY [docs](/docs)\n\n[src]: zotero://select/library/items/OTHER123",
])(
  "a configured key in ambiguous source %j cannot authorize a save",
  async (layout) => {
    for (const group of [false, true]) {
      const f = literalFixture(group, "identifier: ([A-Z0-9]+)");
      f.disk.set(path, matchingNote(literalHeader(layout, group), false));
      const before = new Map(f.disk);
      await expect(f.run("check")).rejects.toThrow();
      child(f, "<p>Edited</p>");
      await expect(f.run("save")).rejects.toThrow();
      blocked(f, before);
    }
  },
);

test.each(literalIdentities.filter(([, , pattern]) => pattern))(
  "literal %s selects the personal destination on both saves",
  async (_, layout, pattern) => {
    const f = literalFixture(false, pattern);
    const header = literalHeader(layout, false);
    const example = matchingNote("~~~\n" + header + "\n~~~", false);
    f.disk.set(sibling, matchingNote(header, false));
    f.disk.set(path, example);
    const before = new Map(f.disk);
    await expect(f.run("check")).resolves.toContain("tile-other");
    await expect(f.run("save")).resolves.toContain("Verified");
    untouched(f, before);
    await f.run("open");
    expect(f.z.launchURL).toHaveBeenCalledWith(
      "obsidian://open?path=" + encodeURIComponent(sibling),
    );
    async function save(h: Fixture, value: string) {
      child(h, "<p>" + value + "</p>");
      await h.run("save");
      expect(h.io.move.mock.calls.map(([, to]) => to)).toEqual([sibling]);
      expect(h.disk.get(sibling)).toBe(
        matchingNote(header, false).replace("Initial", value),
      );
      expect(h.disk.get(path)).toBe(example);
    }
    await save(f, "First");
    await save(literalFixture(false, pattern, f), "Cold");
    const refresh = literalFixture(false, pattern, f);
    await refresh.run("refresh");
    expect(refresh.io.move.mock.calls.map(([, to]) => to)).toEqual([sibling]);
    expect(refresh.disk.get(sibling)).toContain(personalLink);
    expect(refresh.disk.get(path)).toBe(example);
  },
);

test.each([
  "`SAMPLE`",
  "~~~html\nSAMPLE\n~~~",
  "    SAMPLE",
  "Example <code>SAMPLE</code>",
])("HTML example %j cannot redirect genuine filename saves", async (layout) => {
  for (const group of [false, true]) {
    const f = literalFixture(group, "");
    const example = matchingNote(
      layout.replace(
        "SAMPLE",
        literalHeader('<a href="URI">Example</a>', group),
      ),
      false,
    );
    f.disk.set(sibling, example);
    f.disk.set(path, matchingNote("Plain", false));
    const before = new Map(f.disk);
    await expect(f.run("check")).resolves.toContain("item-paper");
    untouched(f, before);
    const save = async (h: Fixture, value: string) => {
      child(h, "<p>" + value + "</p>");
      await h.run("save");
      expect(h.io.move.mock.calls.map(([, to]) => to)).toEqual([path]);
      expect(h.disk.get(path)).toBe(
        matchingNote("Plain", false).replace("Initial", value),
      );
      expect(h.disk.get(sibling)).toBe(example);
    };
    await save(f, "First");
    await save(literalFixture(group, "", f), "Cold");
  }
});

// Independent expected strings. Both serializers must pass through the
// configured template and use the same native parent and selected child.
function prior(group = false) {
  const f = fixture(group);
  const { item, children, z, disk, io, win } = f;
  const library = group ? "groups/222" : "library";
  const uri = (key: string) =>
    "http://zotero.org/" + (group ? library : "users/317") + "/items/" + key;
  const select = "zotero://select/" + library + "/items/" + item.key;
  const encode = (value: unknown) => encodeURIComponent(JSON.stringify(value));
  const position = { pageIndex: 7, rects: [[17.7, 25.25, 35, 42]] };
  const citationItem = { uris: [uri(item.key)], locator: "8" };
  const mark = {
    attachmentURI: uri("PDF12345"),
    annotationKey: "ANN12345",
    pageLabel: "8",
    position,
    citationItem,
  };
  const label = "Tern, p. 8";
  const linked = "([" + label + "](" + select + "))";
  const cite = `<span class="citation" data-citation="${encode({ citationItems: [citationItem] })}">(<span class="citation-item">${label}</span>)</span>`;
  const native = `<ul><li>[x] Chart!</li></ul><p><img data-attachment-key="EMB12345" data-annotation="${encode(mark)}"><br>${cite}</p><p>See: <span class="highlight" data-annotation="${encode({ ...mark, annotationKey: "HLT12345" })}">“blue”</span> ${cite}</p><blockquote><p>[!tip] Try</p><ol start="5"><li>Set <span class="math">$v_i$</span> <a href="https://example.org/">docs</a></li></ol></blockquote>`;
  const legacy = "Pixels/paper/image-8-x18-y25.png",
    modern = "Pixels/paper/ANN12345.png";
  const doc = (body: string) =>
    `\ufeff[Open in Zotero](${select})\r\n%% begin reading_plan %%keep\r\n%% end reading_plan %%\n\n${body}\n\n%% begin reflections %%tail  \r\n%% end reflections %%`;
  const body = `- [x] Chart!\n\n  \n![[${legacy}]]  \n${linked}\n\nSee:  “blue” ${linked}\n\n> [!tip] Try\n> \n> 5. Set $v_i$ [docs](https://example.org/)`;
  const current = `-   [x] Chart!\n\n![[${modern}]] \n\n  \n(${label})\n\nSee: “blue”  (${label})\n\n> [!tip] Try\n> \n> 5.  Set $v_i$ [docs](https://example.org/)\n\n`;
  const layout = String.raw`[Open in Zotero]({{desktopURI}})
{% persist "reading_plan" %}{% endpersist %}

{% for child in notes %}{% if not child.tags.length %}{% set s = child.note %}{% for img in annotations %}{% set s = s | replace(img.id + ")", img.id + ")![[" + img.imageRelativePath + "]]") %}{% endfor %}{{ s | replace(r/\[Go to annotation\]\(zotero:\/\/open-pdf\/[^)]+\)/g, "") }}{% endif %}{% endfor %}

{% persist "reflections" %}{% endpersist %}`;
  disk.set("/v/" + template, layout);
  disk.set(path, doc(body));
  disk.set("/v/" + legacy, "image");
  disk.set("/embedded.png", "image");
  item.getNotes = () => [1];
  Object.assign(children[1]!, {
    parentID: item.id,
    libraryID: 1,
    key: "CHD12345",
    isNote: () => true,
    getNote: () => native,
  });
  const image = {
    key: "ANN12345",
    id: 5,
    libraryID: 1,
    parentID: 4,
    annotationType: "image",
    annotationPageLabel: "8",
    annotationPosition: JSON.stringify(position),
  };
  Object.assign(children[4]!, {
    id: 4,
    libraryID: 1,
    parentID: item.id,
    key: "PDF12345",
    getAnnotations: () => [image],
  });
  const objects: Record<string, unknown> = {
    PDF12345: children[4],
    CHD12345: children[1],
    ANN12345: image,
    HLT12345: { ...image, key: "HLT12345", annotationType: "highlight" },
    EMB12345: {
      key: "EMB12345",
      parentID: 1,
      libraryID: 1,
      isFileAttachment: () => true,
      isEmbeddedImageAttachment: () => true,
      getFilePathAsync: async () => "/embedded.png",
    },
  };
  Object.assign(z, { URI: { getItemURI: (obj: any) => uri(obj.key) } });
  Object.assign(z.Items, {
    getByLibraryAndKeyAsync: async (_: number, k: string) => objects[k],
  });
  const preview = vi.fn<(body: string) => void>();
  const restart = () => {
    const execute = exporter({ io, z, render, win, catalog: catalog(z, io) });
    return (action: "check" | "save" | Command) =>
      execute(item, action, () => true, preview);
  };
  return {
    ...f,
    run: restart(),
    preview,
    objects,
    cite,
    linked,
    select,
    citationItem,
    doc,
    body,
    current,
    native,
    legacy,
    modern,
    image,
    restart,
    layout,
  };
}

test.each([false, true])(
  "prior serialization, group=%s, survives check, save and restart",
  async (group) => {
    const f = prior(group);
    const { run, doc, disk, io, native, body, restart } = f;
    const before = new Map(disk);
    await expect(run("check")).resolves.toMatch(/Verified/);
    await expect(run("save")).resolves.toMatch(/Verified/);
    untouched(f, before);
    child(f, native.replace("Chart", "Graph"));
    await expect(run("check")).rejects.toThrow(/pending/);
    untouched(f, before);
    await expect(run("save")).resolves.toMatch(/Exported/);
    const first = doc(body.replace("Chart", "Graph"));
    expect(disk.get(path)).toBe(first);
    const next = restart();
    child(f, native.replace("Chart", "Plot"));
    await expect(next("save")).resolves.toMatch(/Exported/);
    const last = doc(body.replace("Chart", "Plot"));
    expect(disk.get(path)).toBe(last);
    expect(
      [...disk]
        .filter(([k]) => k.startsWith("/profile/") && k.endsWith(".md"))
        .map(([, v]) => v),
    ).toEqual([doc(body), first]);
    expect(io.copy).not.toHaveBeenCalled();
    disk.set(path, last.replace("Plot", "Outside"));
    const conflict = new Map(disk);
    await expect(next("save")).rejects.toThrow(/External edit/);
    expect(disk).toEqual(conflict);
  },
);

test("exact modern match retains its serialization", async () => {
  const f = prior();
  f.disk.delete("/v/" + f.legacy);
  f.disk.set("/v/" + f.modern, "image");
  f.disk.set(path, f.doc(f.current));
  const before = new Map(f.disk);
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  untouched(f, before);
  child(f, f.native.replace("Chart", "Graph"));
  await f.run("save");
  expect(f.disk.get(path)).toBe(f.doc(f.current.replace("Chart", "Graph")));
});

test.each([
  ["items/AB123456))", "items/XY123456))"],
  ["library/items/AB123456))", "groups/1/items/AB123456))"],
  ["$v_i$", "$v_j$"],
  ["Chart!", "Chart."],
  ["]]  \n", "]] \n"],
  ["[x]", "[ ]"],
  ["x18", "x17"],
  ["Chart", "Extra Chart"],
  ["reading_plan", "other"],
  ["- [x]", "-  [x]"],
  ["p. 8", "p. 9"],
  ["https://example.org/", "https://example.com/"],
  ["\n\n- [x]", "\n- [x]"],
])("prior import cannot conceal a change to %s", async (a, b) => {
  const f = prior();
  const original = f.disk.get(path)!;
  f.disk.set(path, original.replace(a, b));
  expect(f.disk.get(path)).not.toBe(original);
  const before = new Map(f.disk);
  await expect(f.run("save")).rejects.toThrow();
  untouched(f, before);
});

test.each([
  "duplicate",
  "filtered",
  "citation",
  "parent",
  "pdf",
  "missing",
  "cache",
  "embedded",
  "target",
  "position",
  "symlink",
  "escape",
  "layout",
  "constant",
])("reject uncertain prior evidence: %s", async (why) => {
  const f = prior();
  const { disk, legacy, layout, native } = f;
  switch (why) {
    case "duplicate":
      disk.set("/v/Box/item-copy.md", disk.get(path)!);
      break;
    case "filtered":
      Object.assign(f.children[1]!, { getTags: () => [{ tag: "omit" }] });
      break;
    case "citation":
      child(f, native.replaceAll("users%2F317", "users%2F777"));
      break;
    case "parent":
      disk.set(path, disk.get(path)!.replace("library/", "groups/8/"));
      break;
    case "pdf":
      f.image.parentID = 77;
      break;
    case "missing":
      disk.delete("/v/" + legacy);
      break;
    case "cache":
      disk.set("/cache/library/ANN12345.png", "other");
      break;
    case "embedded":
      disk.set("/embedded.png", "other");
      break;
    case "target":
      disk.set("/v/" + legacy, "wrong");
      break;
    case "position":
      f.image.annotationPosition = f.image.annotationPosition.replace(
        "17.7",
        "17.9",
      );
      break;
    case "symlink":
      f.z.File.pathToFile = (p) => ({ isSymlink: () => p.endsWith(legacy) });
      break;
    case "escape":
      disk.set(
        connector,
        settings({ ...format, imageOutputPathTemplate: "../Pixels" }),
      );
      break;
    case "layout":
      disk.set("/v/" + template, layout.replace("{{ s", "extra {{ s"));
      break;
    case "constant":
      disk.set("/v/" + template, f.doc(f.body));
      break;
  }
  const before = new Map(disk);
  await expect(f.run("save")).rejects.toThrow();
  untouched(f, before);
});

test.each(["template", "format", "image", "filtered", "child"])(
  "prior proof remains bound to the %s",
  async (what) => {
    const f = prior();
    await f.run("check");
    child(f, f.native.replace("Chart", "Book"));
    if (what === "template")
      f.disk.set("/v/" + template, "new header\n" + f.layout);
    if (what === "format")
      f.disk.set(
        connector,
        settings({ ...format, outputPathTemplate: "elsewhere" }),
      );
    if (what === "image") f.disk.set("/v/" + f.legacy, "changed");
    if (what === "filtered")
      Object.assign(f.children[1]!, { getTags: () => [{ tag: "omit" }] });
    if (what === "child") Object.assign(f.children[1]!, { key: "NEW12345" });
    const before = new Map(f.disk);
    await expect(f.run("save")).rejects.toThrow();
    untouched(f, before);
  },
);

test("prior ownership cannot transfer to identical text on a tag change", async () => {
  const f = prior();
  await f.run("check");
  Object.assign(f.children[2]!, {
    parentID: f.item.id,
    libraryID: 1,
    key: "NEW12345",
    getNote: () => f.native,
    getTags: () => [],
  });
  Object.assign(f.children[1]!, { getTags: () => [{ tag: "omit" }] });
  f.item.getNotes = () => [1, 2];
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow();
  child(f, f.native.replace("Chart", "Other"));
  await expect(f.run("save")).rejects.toThrow();
  untouched(f, before);
});

test.each(["vault", "cache", "embedded"])(
  "prior %s bytes are checked again after staging",
  async (which) => {
    const f = prior();
    await f.run("check");
    child(f, f.native.replace("Chart", "Other"));
    const file = f.disk.get(path);
    f.io.writeUTF8.mockImplementationOnce(async (tmp, value) => {
      f.disk.set(tmp, value);
      f.disk.set(
        which === "vault"
          ? "/v/" + f.legacy
          : which === "cache"
            ? "/cache/library/ANN12345.png"
            : "/embedded.png",
        "altered",
      );
    });
    await expect(f.run("save")).rejects.toThrow();
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.disk.get(path)).toBe(file);
    expect([...f.disk.keys()].some((k) => k.includes(".zon-tmp-"))).toBe(false);
  },
);

test("prior native citations without images retain localized labels and literal code", async () => {
  const f = prior(true);
  const citation = f.native
    .slice(f.native.indexOf('<span class="citation"'), f.native.indexOf("</p>"))
    .replace("Tern, p. 8", "卷二，第 8 页");
  const html = `<p>文献 ${citation}</p><pre>-   verbatim\n2.  untouched</pre>`;
  const text =
    "文献 ([卷二，第 8 页](zotero://select/groups/222/items/AB123456))\n\n```\n-   verbatim\n2.  untouched\n```";
  child(f, html);
  f.disk.set(path, f.doc(text));
  const before = new Map(f.disk);
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  untouched(f, before);
  child(f, html.replace("文献", "参考"));
  await f.run("save");
  expect(f.disk.get(path)).toBe(f.doc(text.replace("文献", "参考")));
});

test("prior verification checks the actual child, not only a placeholder", async () => {
  const f = prior();
  f.disk.set(
    "/v/" + template,
    f.layout.replace("not child.tags.length", 'not ("-   [x]" in child.note)'),
  );
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow();
  untouched(f, before);
});

type Prior = ReturnType<typeof prior>;
async function rejectPrior(
  f: Prior,
  html: string,
  body: string,
  trusted: boolean,
) {
  if (trusted) await f.run("check");
  else f.disk.set(path, f.doc(body));
  child(f, html);
  f.preview.mockClear();
  const before = new Map(f.disk);
  for (const action of ["check", "save"] as const) {
    await expect(f.run(action)).rejects.toThrow();
    expect(f.preview).not.toHaveBeenCalled();
    untouched(f, before);
  }
  // A failed initial check must not create a write-capable baseline.
  if (!trusted) {
    child(f, f.native.replace("Chart", "Later"));
    await expect(f.run("save")).rejects.toThrow();
    untouched(f, before);
  }
}

for (const trusted of [false, true]) {
  test.each(["https://example.org/image.png", "../folder/scene.png"])(
    "prior unowned Markdown image %s, trusted=" + trusted,
    async (url) => {
      const f = prior();
      await rejectPrior(
        f,
        f.native + `<p>!<a href="${url}">x</a></p>`,
        f.body + `\n\n![x](${url})`,
        trusted,
      );
    },
  );
  test.each(["root", "citation", "annotation"])(
    "prior contradictory %s identity, trusted=" + trusted,
    async (where) => {
      for (const contradiction of [
        { itemData: { id: "http://zotero.org/groups/4/items/AB123456" } },
        { itemData: { id: "http://zotero.org/users/317/items/OTHER123" } },
        { id: "OTHER123" },
        {
          itemData: {
            id: "http://zotero.org/users/317/items/AB123456",
            itemID: "OTHER123",
          },
        },
        {
          uris: { 0: "http://zotero.org/users/317/items/AB123456", length: 1 },
        },
      ]) {
        const f = prior();
        const ref = { ...f.citationItem, ...contradiction };
        const encoded = encodeURIComponent(JSON.stringify([ref]));
        const native =
          where === "root"
            ? `<div data-citation-items="${encoded}">${f.native}</div>`
            : f.native.replace(
                where === "citation"
                  ? /data-citation="([^"]+)"/
                  : /data-annotation="([^"]+)"/,
                (attr, value) => {
                  const meta = JSON.parse(decodeURIComponent(value));
                  if (where === "citation") meta.citationItems = [ref];
                  else meta.citationItem = ref;
                  return attr.replace(
                    value,
                    encodeURIComponent(JSON.stringify(meta)),
                  );
                },
              );
        await rejectPrior(f, native, f.body, trusted);
      }
    },
  );
  test(
    "prior inline code cannot represent a citation, trusted=" + trusted,
    async () => {
      const f = prior();
      // Independent citation beside ordinary prose, not inside an annotation.
      await rejectPrior(
        f,
        f.native + `<p><code>${f.cite}</code></p>`,
        f.body + "\n\n`" + f.linked + "`",
        trusted,
      );
    },
  );
}

test("prior wrapping an existing clickable citation in code stops the next save", async () => {
  const f = prior();
  const extra = `<p>Text ${f.cite}</p>`;
  child(f, f.native + extra);
  f.disk.set(path, f.doc(f.body + "\n\nText " + f.linked));
  await rejectPrior(
    f,
    f.native + extra.replace(f.cite, "<code>" + f.cite + "</code>"),
    "",
    true,
  );
});

test("prior ordinary links and inline code beside a citation stay intact", async () => {
  const f = prior();
  await f.run("check");
  child(
    f,
    f.native +
      `<p><code>ref</code> ${f.cite} <a href="https://example.org/image.png">map</a> <a href="fig.png">local</a></p>`,
  );
  await f.run("save");
  expect(f.disk.get(path)).toBe(
    f.doc(
      f.body +
        "\n\n`ref` " +
        f.linked +
        " [map](https://example.org/image.png) [local](fig.png)",
    ),
  );
});

test.each([
  "embedded path",
  "cache path",
  "annotation",
  "annotation owner",
  "attachment owner",
  "child owner",
  "removed",
  "input",
  "added",
])(
  "prior rechecks live %s while staging even with identical old files",
  async (change) => {
    const f = prior();
    await f.run("check");
    child(f, f.native.replace("Chart", "Other"));
    const before = f.disk.get(path);
    f.disk.set("/same.png", "image");
    f.io.writeUTF8.mockImplementationOnce(async (tmp, value) => {
      f.disk.set(tmp, value);
      switch (change) {
        case "embedded path":
          Object.assign(f.objects.EMB12345!, {
            getFilePathAsync: async () => "/same.png",
          });
          break;
        case "cache path":
          f.z.Annotations.getCacheImagePath = () => "/same.png";
          break;
        case "annotation":
          Object.assign(f.image, { deleted: true });
          break;
        case "annotation owner":
          f.objects.ANN12345 = { ...f.image, parentID: 55 };
          break;
        case "attachment owner":
          Object.assign(f.objects.EMB12345!, { parentID: 66 });
          break;
        case "child owner":
          Object.assign(f.children[1]!, { parentID: 73 });
          break;
        case "removed":
          f.item.getNotes = () => [];
          break;
        case "added":
          f.item.getNotes = () => [1, 2];
          break;
        case "input":
          child(f, f.native);
          break;
      }
    });
    await expect(f.run("save")).rejects.toThrow();
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.disk.get(path)).toBe(before);
    expect(
      [...f.disk.keys()].filter(
        (k) => k.startsWith("/profile/") && k.endsWith(".json"),
      ),
    ).toHaveLength(0);
  },
);

async function verifyPriorHeader(f: ReturnType<typeof prior>) {
  const before = new Map(f.disk);
  await expect(f.run("check")).resolves.toContain("Verified");
  await expect(f.run("save")).resolves.toContain("Verified");
  untouched(f, before);
  child(f, f.native.replace("Chart", "Graph"));
  await expect(f.run("save")).resolves.toContain("Exported");
  expect(f.disk.get(path)).toBe(before.get(path)!.replace("Chart", "Graph"));
  expect(f.io.copy).not.toHaveBeenCalled();
  await expect(f.restart()("check")).resolves.toContain("Verified");
}

test.each([false, true])(
  "prior YAML symbols stay outside the Markdown preamble (group = %s)",
  async (group) => {
    const f = prior(group);
    const yaml = '---\r\ntitle: "A < B, $$ and %%"\r\n---\r\n';
    f.disk.set(path, "\ufeff" + yaml + f.doc(f.body).slice(1));
    f.disk.set("/v/" + template, yaml + f.layout);
    await verifyPriorHeader(f);
  },
);

test.each([
  "---\ntitle: [broken\n---\n",
  "---\ntitle: X\n",
  '---\ntitle: "A < B"\n---\n<div>\n\n',
  "---\ntitle: X\n---\n%%\n",
  "---\ntitle: X\n---\n$$\n",
  "---\ntitle: X\n---\n~~~\n",
  "---\ntitle: X\n---\n%% begin reading_plan %%\n",
])("prior YAML cannot excuse an unsafe parent preamble %j", async (prefix) => {
  const f = prior();
  f.disk.set(path, prefix + f.doc(f.body).slice(1));
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow();
  child(f, f.native.replace("Chart", "Graph"));
  await expect(f.run("save")).rejects.toThrow();
  blocked(f, before);
});

test.each(["note", "constant", "generated"])(
  "prior YAML source agrees with the inline parent in the %s case",
  async (kind) => {
    for (const group of [false, true]) {
      const f = prior(group);
      const yaml = (uri: string) =>
        kind === "generated"
          ? '---\r\nsource: "' + uri + '" # parent\r\n---\r\n'
          : "---\nsource: " + uri + "\n---\n";
      f.disk.set(path, "\ufeff" + yaml(f.select) + f.doc(f.body).slice(1));
      if (kind !== "note")
        f.disk.set(
          "/v/" + template,
          yaml(kind === "constant" ? f.select : "{{desktopURI}}") + f.layout,
        );
      await verifyPriorHeader(f);
    }
  },
);

test.each([
  "library",
  "key",
  "user",
  "alias",
  "conflicting field",
  "duplicate",
  "missing",
  "hidden",
  "protected",
  "constant link",
  "other field",
])("prior YAML source cannot override unsafe evidence (%s)", async (kind) => {
  for (const group of [false, true]) {
    const f = prior(group);
    const owner = group ? "groups/222" : "library";
    const other = f.select.replace(owner, group ? "library" : "groups/222");
    let source = f.select;
    if (kind === "library") source = other;
    if (kind === "key") source = f.select.replace(f.item.key, "ZX987654");
    if (kind === "alias") source = "&ref " + f.select + "\nsecond: *ref";
    if (kind === "conflicting field") source += "\nsecond: " + other;
    if (kind === "user") {
      source += "\nweb: " + webAddress("8");
      Object.assign(f.z, { Users: { getCurrentUserID: () => 7 } });
      const get = f.z.Prefs.get;
      f.z.Prefs.get = (k) =>
        k === "mdbc.matchstrategy"
          ? "zotitemkey"
          : k === "mdbc.zotkeyregexp"
            ? accountPattern
            : get(k);
    }
    const link = "[Open in Zotero](" + f.select + ")";
    const yaml = "---\nsource: " + source + "\n---\n";
    let text = f.doc(f.body).slice(1);
    if (kind === "duplicate") text = link + "\n" + text;
    if (kind === "missing") text = text.replace(link, "");
    if (kind === "hidden") text = text.replace(link, "`" + link + "`");
    if (kind === "protected")
      text = text.replace(link, "").replace("keep", link);
    if (kind === "constant link" || kind === "other field")
      f.disk.set(
        "/v/" + template,
        "---\nsource: {{desktopURI}}\n---\n" +
          (kind === "constant link"
            ? f.layout.replace("{{desktopURI}}", f.select)
            : f.layout + "\n{{desktopURI}}"),
      );
    f.disk.set(path, yaml + text);
    const before = new Map(f.disk);
    await expect(f.run("check")).rejects.toThrow();
    child(f, f.native.replace("Chart", "Graph"));
    await expect(f.run("save")).rejects.toThrow();
    blocked(f, before);
  }
});

test.each(["fence", "inline", "yaml", "comment", "indent", "template"])(
  "prior parent link cannot come from %s",
  async (where) => {
    const f = prior();
    const link = "[Open in Zotero](" + f.select + ")";
    const wrappers = {
      fence: "~~~\n" + link + "\n~~~",
      inline: "`" + link + "`",
      yaml: "---\nlink: " + link + "\n---",
      comment: "<!--\n" + link + "\n-->",
      indent: "    " + link,
      template: link,
    };
    if (where === "template")
      f.disk.set(
        "/v/" + template,
        f.layout.replace("{{desktopURI}}", f.select),
      );
    f.disk.set(
      path,
      f.doc(f.body).replace(link, wrappers[where as keyof typeof wrappers]),
    );
    const before = new Map(f.disk);
    await expect(f.run("check")).rejects.toThrow();
    expect(f.preview).not.toHaveBeenCalled();
    untouched(f, before);
  },
);

test("prior missing style provenance cannot silently convert the next save", async () => {
  const f = prior();
  await f.run("check");
  child(f, f.native.replace("Chart", "First"));
  await f.run("save");
  const file = [...f.disk.keys()].find(
    (k) => k.startsWith("/profile/") && k.endsWith(".json"),
  )!;
  const saved = JSON.parse(f.disk.get(file)!);
  delete saved.legacy;
  f.disk.set(file, JSON.stringify(saved));
  const before = new Map(f.disk);
  child(f, f.native.replace("Chart", "Second"));
  f.preview.mockClear();
  const run = f.restart();
  await expect(run("save")).rejects.toThrow();
  expect(f.disk).toEqual(before);
  expect(f.preview).not.toHaveBeenCalled();
});

test("prior cancellation preserves linked style and does not advance state", async () => {
  const f = prior();
  await f.run("check");
  f.z.Prompt.confirm.mockReturnValueOnce(1);
  const before = new Map(f.disk);
  await expect(f.run("refresh")).resolves.toBe("");
  expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
  untouched(f, before);
  child(f, f.native.replace("Chart", "Next"));
  await f.run("save");
  expect(f.disk.get(path)).toBe(f.doc(f.body.replace("Chart", "Next")));
});

test.each([
  "template",
  "format",
  "extra child",
  "swapped",
  "blank",
  "duplicate",
])("prior equal body cannot ratify a changed %s", async (change) => {
  const f = prior();
  await f.run("check");
  f.preview.mockClear();
  switch (change) {
    case "template":
      f.disk.set("/v/" + template, "Header\n" + f.layout);
      break;
    case "format":
      f.disk.set(connector, settings({ ...format, name: "Other" }));
      break;
    case "duplicate":
      f.disk.set("/v/Box/item-duplicate.md", f.disk.get(path)!);
      break;
    case "blank":
      child(f, "<p></p>");
      break;
    case "swapped":
      Object.assign(f.children[2]!, {
        key: "CHD22222",
        getNote: () => f.native,
        getTags: () => [],
      });
      f.item.getNotes = () => [2];
      break;
    case "extra child":
      f.item.getNotes = () => [1, 2];
      break;
  }
  const before = new Map(f.disk);
  await expect(f.run("check")).rejects.toThrow();
  await expect(f.run("save")).rejects.toThrow();
  expect(f.preview).not.toHaveBeenCalled();
  untouched(f, before);
});

test.each(["img", "duplicate", "other wiki"])(
  "prior final Markdown rejects unverified %s additions",
  async (kind) => {
    const f = prior();
    await f.run("check");
    f.preview.mockClear();
    const extra =
      kind === "img"
        ? "&lt;img src='bad.png'&gt;"
        : "![[" + (kind === "duplicate" ? f.legacy : "another.png") + "]]";
    child(f, f.native + "<p>" + extra + "</p>");
    const before = new Map(f.disk);
    await expect(f.run("save")).rejects.toThrow();
    expect(f.preview).not.toHaveBeenCalled();
    untouched(f, before);
  },
);

test("prior added valid native reference and new prose keep the parent destination", async () => {
  const f = prior();
  await f.run("check");
  const item = { ...f.citationItem, itemData: { id: f.citationItem.uris[0] } };
  const extra = f.cite.replace(
    encodeURIComponent(JSON.stringify(f.citationItem)),
    encodeURIComponent(JSON.stringify(item)),
  );
  child(f, f.native + "<p>See " + extra + "</p>");
  await expect(f.run("save")).resolves.toMatch(/Exported/);
  expect(f.disk.get(path)).toBe(f.doc(f.body + "\n\nSee " + f.linked));
});

test.each([
  "template",
  "settings",
  "backup",
  "stage",
  "identity",
  "match",
  "source",
])(
  "prior composite aborts a staged %s change without advancing trust",
  async (change) => {
    const f = prior();
    await f.run("check");
    child(f, f.native.replace("Chart", "First"));
    await f.run("save");
    const before = new Map(f.disk);
    const [record, baseline] = state(f);
    child(f, f.native.replace("Chart", "Next"));
    vi.clearAllMocks();
    f.io.writeUTF8.mockImplementationOnce(async (tmp, value) => {
      f.disk.set(tmp, value);
      switch (change) {
        case "template":
          f.disk.set("/v/" + template, "new header\n" + f.layout);
          break;
        case "settings":
          f.disk.set(connector, settings({ ...format, name: "other" }));
          break;
        case "backup":
          f.disk.set(
            [...f.disk.keys()].find(
              (k) =>
                k.startsWith("/profile/") &&
                k.endsWith(".md") &&
                !before.has(k),
            )!,
            "external",
          );
          break;
        case "stage":
          f.disk.set(tmp, "other bytes");
          break;
        case "identity":
          f.disk.set(
            path,
            f.disk.get(path)!.replace("library/items", "groups/5/items"),
          );
          break;
        case "match":
          f.disk.set("/v/Box/item-duplicate.md", f.disk.get(path)!);
          break;
        case "source":
          f.disk.set("/embedded.png", "other");
          break;
      }
    });
    await expect(f.run("save")).rejects.toThrow();
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.io.copy).not.toHaveBeenCalled();
    expect(f.disk.get(record)).toBe(baseline);
    expect(f.disk.get(path)).toBe(
      change === "identity"
        ? before.get(path)!.replace("library/items", "groups/5/items")
        : before.get(path),
    );
    f.disk.clear();
    for (const [k, v] of before) f.disk.set(k, v);
    await expect(f.run("save")).resolves.toMatch(/Exported/);
    expect(f.disk.get(path)).toBe(f.doc(f.body.replace("Chart", "Next")));
  },
);

test.each(["global", "redacted", "duplicate"])(
  "prior single image cannot claim ownership via %s output",
  async (how) => {
    const f = prior();
    const embed = "![[{{annotations[0].imageRelativePath}}]]";
    const layout =
      how === "global"
        ? f.layout
            .replace(/\{% for img .*?endfor %\}/, "")
            .replace("{{ s |", embed + "{{ s |")
        : how === "redacted"
          ? f.layout
              .replace("{{ s |", "{{ s | replace(r/!\\[\\[.*?\\]\\]/g,'') |")
              .replace("{% endif %}", embed + "{% endif %}")
          : f.layout.replace("{{ s |", embed + "{{ s |");
    f.disk.set("/v/" + template, layout);
    const before = new Map(f.disk);
    await expect(f.run("check")).rejects.toThrow(/filter/);
    expect(f.preview).not.toHaveBeenCalled();
    untouched(f, before);
  },
);

test("prior composite requires stored template evidence even for identical bytes", async () => {
  const f = prior();
  await f.run("check");
  child(f, f.native.replace("Chart", "First"));
  await f.run("save");
  const [record, baseline] = state(f);
  const saved = JSON.parse(baseline);
  delete saved.template;
  f.disk.set(record, JSON.stringify(saved));
  vi.clearAllMocks();
  const run = f.restart();
  const before = new Map(f.disk);
  await expect(run("check")).rejects.toThrow();
  child(f, f.native.replace("Chart", "Second"));
  await expect(run("save")).rejects.toThrow();
  expect(f.preview).not.toHaveBeenCalled();
  untouched(f, before);
});

test.each([false, true])(
  "prior list-continuation sample cannot override a real callout or conceal a conflict (group = %s)",
  async (wrong) => {
    const f = prior();
    const sample =
      "- Example\n\n    ~~~md\n    " + personalLink + "\n    ~~~\n\n";
    const decoy = f.doc(f.body).replace(personalLink, sample);
    f.disk.set(sibling, decoy);
    const real = f
      .doc(f.body)
      .replace(
        personalLink,
        sample + reference(wrong ? groupLink : personalLink),
      );
    f.disk.set(path, real);
    f.disk.set(
      "/v/" + template,
      f.layout.replace(
        "[Open in Zotero]({{desktopURI}})",
        reference("[Open in Zotero]({{desktopURI}})"),
      ),
    );
    const before = new Map(f.disk);
    if (wrong) {
      for (const run of [f.run, f.restart()]) {
        await expect(run("check")).rejects.toThrow(/library/);
        child(f, f.native.replace("Chart", "New"));
        await expect(run("save")).rejects.toThrow(/library/);
      }
      blocked(f, before);
      return;
    }
    await expect(f.run("check")).resolves.toMatch(/item-paper/);
    untouched(f, before);
    child(f, f.native.replace("Chart", "First"));
    await f.run("save");
    child(f, f.native.replace("Chart", "Second"));
    await f.restart()("save");
    expect(f.disk.get(path)).toBe(real.replace("Chart", "Second"));
    expect(f.disk.get(sibling)).toBe(decoy);
    expect(f.io.move.mock.calls.map(([, to]) => to)).toEqual([path, path]);
  },
);

test.each(["pending", "missing owner", "duplicate", "template"])(
  "prior %s early return cannot replace verified state",
  async (why) => {
    const f = prior();
    await f.run("check");
    child(f, f.native.replace("Chart", "Initial"));
    await f.run("save");
    const [record, baseline] = state(f);
    vi.clearAllMocks();
    switch (why) {
      case "pending":
        f.disk.set(record + ".pending", "retained");
        break;
      case "missing owner":
        f.item.getNotes = () => [2];
        break;
      case "duplicate":
        f.disk.set(sibling, f.disk.get(path)!);
        break;
      case "template":
        f.disk.set("/v/" + template, "another header\n" + f.layout);
        break;
    }
    const before = new Map(f.disk);
    for (const run of [f.run, f.restart()]) {
      await expect(run("check")).rejects.toThrow();
      child(f, f.native.replace("Chart", "Denied"));
      await expect(run("save")).rejects.toThrow();
    }
    expect(f.disk.get(record)).toBe(baseline);
    blocked(f, before);
  },
);

test("prior interrupted state persistence does not publish new memory authority", async () => {
  const f = prior();
  await f.run("check");
  child(f, f.native.replace("Chart", "First"));
  await f.run("save");
  const [record, old] = state(f);
  const write = f.io.writeUTF8.getMockImplementation()!;
  f.io.writeUTF8.mockImplementation(async (p, s) => {
    if (p === record) throw Error("state unavailable");
    await write(p, s);
  });
  child(f, f.native.replace("Chart", "Second"));
  await expect(f.run("save")).rejects.toThrow("state unavailable");
  expect(f.disk.get(path)).toBe(f.doc(f.body.replace("Chart", "Second")));
  expect(f.disk.get(record)).toBe(old);
  const before = new Map(f.disk);
  vi.clearAllMocks();
  child(f, f.native.replace("Chart", "Third"));
  for (const run of [f.run, f.restart()]) {
    await expect(run("save")).rejects.toThrow(/External edit/);
  }
  blocked(f, before);
});

test("prior pending marker appearing during verification prevents a first baseline", async () => {
  const f = prior();
  let tracking = false;
  const read = f.io.readUTF8;
  const exists = f.io.exists;
  let pending = "";
  f.io.exists = async (p) => {
    if (p.endsWith(".json.pending")) pending = p;
    return exists(p);
  };
  f.io.readUTF8 = async (p) => {
    const value = await read(p);
    if (pending && p === connector && !tracking) {
      tracking = true;
      f.disk.set(pending, "another writer");
    }
    return value;
  };
  await expect(f.run("check")).rejects.toThrow(/interrupted/);
  expect(f.disk.get(pending)).toBe("another writer");
  f.disk.delete(pending);
  child(f, f.native.replace("Chart", "Denied"));
  const before = new Map(f.disk);
  await expect(f.run("save")).rejects.toThrow(/verified baseline/);
  untouched(f, before);
});

test.each([
  ["thematic break", "* * *\n\n    " + personalLink],
  ["quoted thematic break", "> - - -\n>\n>     " + personalLink],
  ["empty list continuation", "-\n\n    " + personalLink],
  [
    "list continuation fence",
    "- Sample\n\n    ~~~md\n    " + personalLink + "\n    ~~~",
  ],
])(
  "prior %s decoy cannot redirect a qualified callout or hide a library conflict",
  async (_, example) => {
    for (const wrong of [false, true]) {
      const f = prior();
      const sample = f.doc(f.body).replace(personalLink, example);
      const actual = f
        .doc(f.body)
        .replace(
          personalLink,
          example + "\n\n" + reference(wrong ? groupLink : personalLink),
        );
      f.disk.set(path, actual);
      f.disk.set(sibling, sample);
      f.disk.set(
        "/v/" + template,
        f.layout.replace(
          "[Open in Zotero]({{desktopURI}})",
          reference("[Open in Zotero]({{desktopURI}})"),
        ),
      );
      const before = new Map(f.disk);
      if (wrong) {
        for (const run of [f.run, f.restart()]) {
          await expect(run("check")).rejects.toThrow(/library/);
          child(f, f.native.replace("Chart", "Changed"));
          await expect(run("save")).rejects.toThrow(/library/);
        }
        blocked(f, before);
        continue;
      }
      await expect(f.run("check")).resolves.toMatch(/item-paper/);
      untouched(f, before);
      child(f, f.native.replace("Chart", "First"));
      await f.run("save");
      child(f, f.native.replace("Chart", "Next"));
      await f.restart()("save");
      expect(f.disk.get(path)).toBe(actual.replace("Chart", "Next"));
      expect(f.disk.get(sibling)).toBe(sample);
      expect(f.io.move.mock.calls.map(([, to]) => to)).toEqual([path, path]);
      expect(f.io.copy).not.toHaveBeenCalled();
    }
  },
);

test("prior state failure cannot transfer equal text to another child on a warm or cold check", async () => {
  const f = prior();
  await f.run("check");
  child(f, f.native.replace("Chart", "First"));
  await f.run("save");
  const [file, stateBefore] = state(f);
  const write = f.io.writeUTF8.getMockImplementation()!;
  f.io.writeUTF8.mockImplementation(async (p, s) => {
    if (p === file) throw Error("state unavailable");
    await write(p, s);
  });
  const next = f.native.replace("Chart", "Second");
  child(f, next);
  await expect(f.run("save")).rejects.toThrow("state unavailable");
  expect(f.disk.get(file)).toBe(stateBefore);
  expect(f.disk.get(path)).toBe(f.doc(f.body.replace("Chart", "Second")));
  f.item.getNotes = () => [2];
  Object.assign(f.children[2]!, {
    key: "RED12345",
    getNote: () => next,
    getTags: () => [],
  });
  const before = new Map(f.disk);
  vi.clearAllMocks();
  for (const run of [f.run, f.restart()]) {
    await expect(run("check")).rejects.toThrow();
    await expect(run("save")).rejects.toThrow();
  }
  blocked(f, before);
});

test.each([
  ["> [!info] Reference\n>     LINK", true],
  ["> [!info] Metadata\n> - **References**:: LINK", true],
  [
    "- Example\n\n    ~~~md\n    LINK\n    ~~~\n\n> [!info] Reference\n> LINK",
    true,
  ],
  ["* * *\n\n    LINK\n\n> [!info] Reference\n> LINK", true],
  ["> [!info] Reference\n>\n>     LINK", false],
  ["- Source\n\n      LINK", false],
  ["%%\nLINK\n%%", false],
  ["$$\nLINK\n$$", false],
] as const)("prior catalog evidence for %s", async (header, valid) => {
  const f = prior();
  const real = header.replaceAll("LINK", personalLink);
  const sourceLink = "[Open in Zotero]({{desktopURI}})";
  const templateHeader = header.replaceAll("LINK", (_, offset) =>
    offset === header.lastIndexOf("LINK") ? sourceLink : personalLink,
  );
  f.disk.set(
    path,
    f.doc(f.body).replace(personalLink, () => real),
  );
  f.disk.set(
    "/v/" + template,
    f.layout.replace(sourceLink, () => templateHeader),
  );
  const before = new Map(f.disk);
  if (!valid) {
    await expect(f.run("check")).rejects.toThrow();
    await expect(f.run("save")).rejects.toThrow();
    blocked(f, before);
    return;
  }
  await expect(f.run("check")).resolves.toMatch(/Verified/);
  untouched(f, before);
  child(f, f.native.replace("Chart", "First"));
  await f.run("save");
  child(f, f.native.replace("Chart", "Next"));
  await f.restart()("save");
  expect(f.disk.get(path)).toBe(before.get(path)!.replace("Chart", "Next"));
});

test("escaped label closers and raw target punctuation survive marked text on export", () => {
  const source = "[old](https://a.example)[paper\\](https://b.example)";
  const raw = String.raw`\[old\](https://a.example)\[paper\\\](https://b.example)`;
  expect(toMarkdown("<ul><li>[b] " + source + "</li></ul>")).toBe(
    "-   [b] " + raw,
  );
  expect(
    toMarkdown("<blockquote><p>[!tip] " + source + "</p></blockquote>"),
  ).toBe("> [!tip] " + raw);
  expect(
    toMarkdown("<p>[old](https://a.example/<code>v</code>/==tag/x==</p>"),
  ).toBe("\\[old\\](https://a.example/`v`/==tag/x==");
});

test("a definition used only in protected text still blocks fallback", async () => {
  for (const group of [false, true]) {
    const f = literalFixture(group, webItem);
    const header =
      "---\ncitekey: paper\n---\n" + literalHeader(definitions[0][1], !group);
    const original = matchingNote(header, false).replace(
      "%% end reflections %%",
      "\n[Source][src]\n%% end reflections %%",
    );
    f.disk.set(path, original);
    const before = new Map(f.disk);
    for (const h of [f, literalFixture(group, webItem, f)]) {
      child(h, "<p>Edited</p>");
      for (const action of ["check", "open", "save", "refresh"] as const)
        await expect(h.run(action)).rejects.toThrow(/library/);
      expect(h.z.launchURL).not.toHaveBeenCalled();
      blocked(h, before);
    }
  }
});

test.each([...headerIdentities, ...definitions])(
  "%s appearing after staging prevents replacement in either library",
  async (_, layout, pattern) => {
    for (const group of [false, true])
      for (const action of ["create", "refresh", "save"] as const) {
        const f = literalFixture(group, pattern);
        const original = matchingNote(
          pattern ? "---\ncitekey: paper\n---\nSource" : "Fallback",
          false,
        );
        if (action !== "create") f.disk.set(path, original);
        if (action === "save") {
          await f.run("check");
          child(f, "<p>Edited</p>");
        }
        const other = matchingNote(literalHeader(layout, group), false);
        const expected = new Map(f.disk).set(sibling, other);
        f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
          expect(p).toContain(".zon-tmp-");
          f.disk.set(p, text);
          f.disk.set(sibling, other);
        });
        await expect(f.run(action)).rejects.toThrow(/library|changed|match/i);
        expect(f.io.move).not.toHaveBeenCalled();
        // Staging an existing file leaves its verified backup.
        if (action !== "create") {
          const [[backup]] = f.io.write.mock.calls;
          expect(backup).toMatch(/^\/profile\/.*\.md$/);
          expected.set(backup, original);
        }
        expect(f.disk).toEqual(expected);
      }
  },
);

test.each([
  "tag",
  "content",
  "added",
  "moved",
  "parent",
  "duplicate",
  "filter",
  "state",
  "guard",
])(
  "stale %s cannot publish a proposal or advance profile ownership",
  async (change) => {
    for (const group of [false, true])
      for (const phase of ["confirm", "stage"])
        for (const action of ["create", "refresh", "save"] as const) {
          if (phase === "confirm" && action === "save") continue;
          const f = literalFixture(group, webItem);
          const original = matchingNote(
            "---\ncitekey: paper\n---\nSource",
            false,
          );
          if (action !== "create") f.disk.set(path, original);
          if (action === "save") await f.run("check");
          f.preview.mockClear();
          child(f, "<p>Private edit</p>");
          let marker = "";
          const exists = f.io.exists;
          f.io.exists = async (p) => {
            if (p.endsWith(".pending")) marker = p;
            return exists(p);
          };
          const before = new Map(f.disk);
          const changeInput = vi.fn(() => {
            switch (change) {
              case "tag":
                Object.assign(f.children[1]!, {
                  getTags: () => [{ tag: "orange" }],
                });
                break;
              case "content":
                child(f, "<p>Newer</p>");
                break;
              case "added":
                f.item.getNotes = () => [1, 2];
                break;
              case "moved":
                Object.assign(f.children[1]!, { parentID: 101 });
                break;
              case "parent":
                f.item.libraryID = group ? 1 : 2;
                break;
              case "duplicate":
                Object.assign(f.children[101]!, { getField: () => "PAPER" });
                break;
              case "filter": {
                const get = f.z.Prefs.get;
                f.z.Prefs.get = (k) =>
                  k === "obsidianlive.filepattern" ? "^other[.]md$" : get(k);
                break;
              }
              default: {
                const file = change === "guard" ? marker : marker.slice(0, -8);
                expect(marker).toMatch(/[.]json[.]pending$/);
                before.set(file, "concurrent");
                f.disk.set(file, "concurrent");
              }
            }
          });
          if (phase === "confirm")
            f.z.Prompt.confirm.mockImplementationOnce(() => {
              changeInput();
              return 0;
            });
          else
            f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
              expect(p).toContain(".zon-tmp-");
              f.disk.set(p, text);
              changeInput();
            });
          const outcome = await f.run(action).catch(() => "");
          expect(changeInput).toHaveBeenCalledOnce();
          expect(outcome).toBe("");
          expect(f.preview).not.toHaveBeenCalled();
          expect(f.io.move).not.toHaveBeenCalled();
          if (phase === "stage" && action !== "create")
            before.set(f.io.write.mock.calls[0][0], original);
          expect(f.disk).toEqual(before);
        }
  },
);

const accountPattern =
  "https://www[.]zotero[.]org/users/[0-9]+/items/([A-Z0-9]{8})";
const webAddress = (user: string) =>
  "https://www.zotero.org/users/" + user + "/items/AB123456";
function accountFixture(
  user: unknown,
  from?: Fixture,
  pattern = accountPattern,
) {
  const f = literalFixture(false, pattern, from);
  const users = { getCurrentUserID: () => user };
  Object.assign(f.z, { Users: users });
  return { ...f, users };
}
test.each(["inline", "HTML", "definition", "bare", "linked field", "direct"])(
  "a configured personal %s requires the current numeric owner, including after restart",
  async (form) => {
    const pattern =
      form === "linked field"
        ? String.raw`Item ID: \[([A-Z0-9]{8})\]\(https://www[.]zotero[.]org/users/[0-9]+/items/\1\)`
        : accountPattern;
    const claim = (id: string) => {
      const url = webAddress(id);
      if (form === "HTML")
        return '<a href="' + url.replace(":", "&#58;") + '">Source</a>';
      if (form === "definition")
        return "[src]: " + url.replace("/users/", "/us%65rs/");
      if (form === "bare") return url;
      if (form === "linked field") return "Item ID: [AB123456](" + url + ")";
      return "[Web](" + url + ")";
    };
    for (const [current, ids, ok] of [
      [7, ["7"], true],
      ["7", ["7"], true],
      [7, ["8"], false],
      [7, ["7", "8"], false],
      [undefined, ["7"], false],
      [1, ["7"], false],
      [7, ["07"], false],
      [0, ["0"], false],
    ] as const) {
      const init = (from?: Fixture) => accountFixture(current, from, pattern);
      const f = init();
      const header =
        (form === "direct" ? "" : reference(personalLink) + "\n\n") +
        ids.map(claim).join("\n\n");
      const text = matchingNote(header, false);
      f.disk.set(sibling, text);
      if (form !== "direct")
        f.disk.set(
          path,
          matchingNote("---\ncitekey: paper\n---\nSource", false),
        );
      const before = new Map(f.disk);
      if (!ok) {
        for (const action of [
          "check",
          "open",
          "create",
          "refresh",
          "save",
        ] as const)
          await expect(f.run(action)).rejects.toThrow(/library/);
        blocked(f, before);
        expect(f.z.launchURL).not.toHaveBeenCalled();
        const cold = init(f);
        child(cold, "<p>Second</p>");
        await expect(cold.run("save")).rejects.toThrow(/library/);
        blocked(cold, before);
        continue;
      }
      await expect(f.run("check")).resolves.toContain("tile-other");
      await f.run("open");
      expect(f.z.launchURL).toHaveBeenCalledOnce();
      for (const value of ["First", "Second"]) {
        const h = value === "First" ? f : init(f);
        child(h, "<p>" + value + "</p>");
        await h.run("save");
        expect(h.io.move.mock.calls.map(([, to]) => to)).toEqual([sibling]);
        expect(h.disk.get(sibling)).toBe(text.replace("Initial", value));
        expect(h.disk.get(path)).toBe(before.get(path));
      }
      const other = accountFixture(8, f, pattern);
      child(other, "<p>Other</p>");
      await expect(other.run("save")).rejects.toThrow(/library/);
      blocked(other, f.disk);
    }
  },
);

test.each(["confirm", "staged", "insertion"])(
  "personal ownership changing at %s stops publication",
  async (phase) => {
    for (const action of ["create", "refresh", "save"] as const) {
      if (phase === "confirm" && action === "save") continue;
      const f = accountFixture(7);
      const original = matchingNote(
        reference(personalLink) + "\n\n[src]: " + webAddress("7"),
        false,
      );
      if (action !== "create") f.disk.set(path, original);
      if (action === "save") await f.run("check");
      child(f, "<p>Changed</p>");
      f.preview.mockClear();
      if (phase === "confirm")
        f.z.Prompt.confirm.mockImplementationOnce(() => {
          f.users.getCurrentUserID = () => 8;
          return 0;
        });
      else
        f.io.writeUTF8.mockImplementationOnce(async (p, s) => {
          f.disk.set(p, s);
          if (phase === "staged") f.users.getCurrentUserID = () => undefined;
          else
            f.disk.set(
              sibling,
              matchingNote("[src]: " + webAddress("8"), false),
            );
        });
      expect(await f.run(action).catch(() => "")).toBe("");
      expect(f.preview).not.toHaveBeenCalled();
      expect(f.io.move).not.toHaveBeenCalled();
      expect(f.disk.get(path)).toBe(action === "create" ? undefined : original);
      expect(state(f)).toBeUndefined();
    }
  },
);

// Join the production settings gate and writer over the same synthetic disk.
function automaticFixture() {
  const f = fixture();
  const { z, io } = f;
  const get = z.Prefs.get;
  const prefs = new Map<string, unknown>();
  const observers = new Map<string, () => void>();
  const set = (name: string, value: unknown) => {
    prefs.set(name, value);
    observers.get(name)?.();
  };
  Object.assign(z.Prefs, {
    get: (name: string) => prefs.get(name) ?? get(name),
    set,
    registerObserver(name: string, fn: () => void) {
      observers.set(name, fn);
      return name;
    },
    unregisterObserver(name: string) {
      observers.delete(name);
    },
  });
  const stat = io.stat;
  io.stat = async (p) =>
    ["/v", "/profile"].includes(p)
      ? { type: "directory", lastModified: 1, size: 1 }
      : stat(p);
  z.File.pathToFile = (p: string) => ({
    isSymlink: () => p === "/v/link",
    isReadable: () => true,
    isWritable: () => true,
  });
  const gate = exportAccess(z, io, render);
  z.ObsidianLiveExport = gate;
  child(f, "<p>First</p>");
  return { ...f, gate, set };
}

test("manual actions work while off, and the same text-only note requires consent before automatic writes", async () => {
  const f = automaticFixture();
  await f.run("create");
  await f.run("open");
  expect(f.z.launchURL).toHaveBeenCalledOnce();
  f.fields.title = "Second";
  f.disk.set(connector, settings({ templatePath: template }));
  await f.run("refresh");
  expect(f.z.Prompt.confirm).toHaveBeenCalledTimes(2);
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await f.gate.recheck();
  f.set("obsidianlive.export", true);
  expect(await f.run("save")).toBe("");
  untouched(f, before);
  await f.gate.set(true);
  expect(await f.run("check")).toMatch(/Verified/);
  untouched(f, before);
  child(f, "<p>Second save</p>");
  expect(await f.run("save")).toMatch(/Exported/);
  expect(f.disk.get(path)).toContain("Second save");
  expect(f.io.copy).not.toHaveBeenCalled();
  await f.gate.set(false);
  vi.clearAllMocks();
  const after = new Map(f.disk);
  child(f, "<p>Off</p>");
  expect(await f.run("save")).toBe("");
  untouched(f, after);
});
test.each(["vault", "matching", "off", "format", "template"])(
  "a staged automatic update loses authority on %s change",
  async (change) => {
    const f = automaticFixture();
    await f.run("create");
    await f.gate.recheck();
    await f.gate.set(true);
    expect(f.gate.active()).toBe(true);
    vi.clearAllMocks();
    const note = f.disk.get(path);
    const prior = state(f);
    child(f, html);
    f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
      f.disk.set(p, text);
      if (change === "vault") f.set("mdbc.sourcedir", "/other");
      if (change === "matching") f.set("mdbc.matchstrategy", "citekeyyaml");
      if (change === "off") await f.gate.set(false);
      if (change === "format")
        f.disk.set(connector, settings({ ...format, name: "changed" }));
      if (change === "template")
        f.disk.set("/v/" + template, "changed" + source);
    });
    await expect(f.run("save")).rejects.toThrow();
    expect(f.io.copy).toHaveBeenCalledOnce();
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.disk.get(path)).toBe(note);
    expect(state(f)).toEqual(prior);
    expect(
      [...f.disk.keys()].some((p) => p.includes(".zon-tmp-") || p === image),
    ).toBe(false);
    expect(f.gate.active()).toBe(false);
  },
);
test("an unwritable matched file blocks automatic staging and backup", async () => {
  const f = automaticFixture();
  await f.run("create");
  await f.gate.recheck();
  await f.gate.set(true);
  child(f, "<p>Later</p>");
  const get = f.z.File.pathToFile;
  f.z.File.pathToFile = (p) => ({ ...get(p), isWritable: () => p !== path });
  vi.clearAllMocks();
  const before = new Map(f.disk);
  await expect(f.run("save")).rejects.toThrow(/write access/);
  untouched(f, before);
});

test.each(["check", "save"] as const)(
  "observed setup loss during %s matching requires new consent after repair",
  async (action) => {
    for (const change of [
      "invalid template",
      "missing format",
      "different valid template",
      "unreadable template",
    ]) {
      const f = automaticFixture();
      await f.run("create");
      await f.gate.recheck();
      await f.gate.set(true);
      const listing = f.io.getChildren;
      const realRender = vi.fn(render);
      const execute = exporter({
        io: f.io,
        z: f.z,
        win: f.win,
        catalog: catalog(f.z, f.io),
        render: realRender,
      });
      f.io.getChildren = async (p) => {
        const result = await listing(p);
        if (change === "missing format") f.disk.delete(connector);
        else if (change === "unreadable template")
          f.disk.delete("/v/" + template);
        else
          f.disk.set(
            "/v/" + template,
            change === "invalid template" ? "{% invalid %}" : "Other " + source,
          );
        return result;
      };
      vi.clearAllMocks();
      const before = new Map(f.disk);
      await expect(execute(f.item, action, () => true)).rejects.toThrow();
      f.io.getChildren = listing;
      f.disk.set(connector, settings(format));
      f.disk.set("/v/" + template, source);
      untouched(f, before);
      expect(f.gate.active(), change).toBe(false);
      expect(f.z.Prefs.get("obsidianlive.export")).toBe(false);
      expect(f.z.Prefs.get("obsidianlive.exportBinding")).toBeFalsy();
      expect(realRender).not.toHaveBeenCalled();
      child(f, "<p>next edit</p>");
      await f.gate.recheck();
      expect(await f.run("save")).toBe("");
      untouched(f, before);
      await f.gate.set(true);
      expect(await f.run("save")).toMatch(/Exported/);
    }
  },
);
test.each([
  settings(format) + "\n",
  JSON.stringify({ extra: "unrelated", exportFormats: [format] }),
  settings(format, { templatePath: "other.md" }),
])("unrelated connector change %# keeps an approved save", async (raw) => {
  const f = automaticFixture();
  await f.run("create");
  await f.gate.recheck();
  await f.gate.set(true);
  const binding = f.z.Prefs.get("obsidianlive.exportBinding");
  f.disk.set(connector, raw);
  child(f, "<p>next edit</p>");
  expect(await f.run("save")).toMatch(/Exported/);
  await f.gate.recheck();
  expect(f.gate.active()).toBe(true);
  expect(f.z.Prefs.get("obsidianlive.exportBinding")).toBe(binding);
});

test.each(["before", "during"])(
  "passive setup refresh keeps a native save received %s the check",
  async (phase) => {
    const f = automaticFixture();
    await f.run("create");
    await f.gate.recheck();
    await f.gate.set(true);
    const w = createWindow(
      '<div id="zotero-item-pane-content"><note-editor id="zotero-note-editor"></note-editor></div>',
    );
    const frame = createWindow(
      '<div class="primary-editor"></div>',
      "resource://zotero/note-editor/editor.html",
    );
    frame.document.head.append = frame.document.head.appendChild;
    const instance = { instanceID: "save" };
    frame.wrappedJSObject = { _currentEditorInstance: instance };
    const note = Object.assign(f.children[1]!, {
      isNote: () => true,
      parentID: f.item.id,
      parentItem: f.item,
    });
    Object.assign(w.document.querySelector("note-editor"), {
      item: note,
      getCurrentInstance: () => instance,
      _iframe: { contentDocument: frame.document },
    });
    Object.assign(w, {
      TextEncoder,
      TextDecoder,
      crypto,
      setInterval: vi.fn(),
      clearInterval: vi.fn(),
    });
    const registerObserver = vi.fn();
    let release!: () => void;
    const debounce = new Promise<void>((ok) => {
      release = ok;
    });
    Object.assign(f.z, {
      Notifier: { registerObserver, unregisterObserver: vi.fn() },
      Promise: {
        delay: (ms: number) => (ms === 2500 ? debounce : Promise.resolve()),
      },
      debug: vi.fn(),
    });
    Object.assign(f.z.Items, { get: () => note });
    Object.assign(f.z.File, {
      getResourceAsync: async (url: string) =>
        url.endsWith(".css") ? "body{}" : "{}",
    });
    const get = f.z.Prefs.get;
    Object.assign(f.z.Prefs, {
      get: (key: string) =>
        /^obsidianlive\.(links|papers|callouts|checkboxes|slash|markdown|latex)$/.test(
          key,
        )
          ? false
          : get(key),
    });
    vi.stubGlobal("Zotero", f.z);
    vi.stubGlobal("IOUtils", f.io);
    vi.stubGlobal("renderTemplate", render);
    const widget = vi
      .spyOn(status, "bindStatus")
      .mockReturnValue({ paint: vi.fn(), clean: vi.fn() });
    const queue: (() => Promise<void>)[] = [];
    const host = mount(w, async (fn) => {
      queue.push(fn);
    });
    try {
      await vi.waitFor(() => expect(queue.length).toBe(1));
      await queue.shift()!();
      expect(widget.mock.calls.at(-1)![1]()?.kind).toBe("verified");
      child(f, "<p>queued edit</p>");
      const save = () =>
        registerObserver.mock.calls[0][0].notify("modify", "item", [1], {
          1: { noteEditorID: "save" },
        });
      if (phase === "before") save();
      const recheck = f.gate.recheck();
      if (phase === "during") save();
      await recheck;
      release();
      await new Promise((ok) => setTimeout(ok, 0));
      for (const job of queue.splice(0)) await job();
      expect(f.disk.get(path)).toContain("queued edit");
      expect(f.gate.active()).toBe(true);
    } finally {
      host.detach();
      widget.mockRestore();
      vi.unstubAllGlobals();
    }
  },
);

test.each(["match", "render"] as const)(
  "an item-only %s failure preserves consent, but concurrent setup loss revokes it",
  async (phase) => {
    for (const change of [false, true]) {
      const f = automaticFixture();
      await f.run("create");
      await f.gate.recheck();
      await f.gate.set(true);
      const fail = () => {
        if (change) f.disk.delete(connector);
      };
      const execute = exporter({
        io: f.io,
        z: f.z,
        win: f.win,
        catalog: catalog(f.z, f.io),
        render: () => {
          fail();
          throw Error("item-specific");
        },
      });
      if (phase === "match")
        f.io.getChildren = async () => {
          fail();
          return [];
        };
      vi.clearAllMocks();
      const before = new Map(f.disk);
      await expect(execute(f.item, "save", () => true)).rejects.toThrow();
      f.disk.set(connector, settings(format));
      expect(f.gate.active()).toBe(!change);
      untouched(f, before);
    }
  },
);

test("an unrelated edit during staging cancels only the current attempt", async () => {
  const f = automaticFixture();
  await f.run("create");
  await f.gate.recheck();
  await f.gate.set(true);
  child(f, "<p>new text</p>");
  const note = f.disk.get(path);
  f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
    f.disk.set(p, text);
    f.disk.set(connector, settings(format) + "\n");
  });
  await expect(f.run("save")).rejects.toThrow(/changed/);
  expect(f.disk.get(path)).toBe(note);
  expect(f.gate.active()).toBe(true);
  expect(await f.run("save")).toMatch(/Exported/);
});

test.each(["valid", "failed", "disabled", "replaced", "external edit"])(
  "a passive recheck during the final target read blocks publication until settled (%s)",
  async (outcome) => {
    const f = automaticFixture();
    await f.run("create");
    await f.gate.recheck();
    await f.gate.set(true);
    const original = f.disk.get(path)!;
    const prior = state(f);
    child(f, html);
    vi.clearAllMocks();

    const read = f.io.read;
    const staged = () =>
      [...f.disk.keys()].some((p) => p.includes(".zon-tmp-"));
    let reads = 0;
    let pending: Promise<void> | undefined;
    let release!: (files: string[]) => void, fail!: (error: Error) => void;
    const listing = new Promise<string[]>((resolve, reject) => {
      release = resolve;
      fail = reject;
    });
    f.io.read = async (p) => {
      const bytes = await read(p);
      if (p === path && staged() && ++reads === 1) {
        vi.spyOn(f.io, "getChildren").mockReturnValueOnce(listing);
        pending = f.gate.recheck();
      }
      return bytes;
    };
    const move = f.io.move.getMockImplementation()!;
    const approvals: boolean[] = [];
    f.io.move.mockImplementation((...args) => {
      approvals.push(f.gate.active());
      return move(...args);
    });
    const saving = f.run("save").catch((error) => error);
    await vi.waitFor(() => expect(pending).toBeDefined());
    expect(f.gate.active()).toBe(false);
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.disk.get(path)).toBe(original);
    expect(staged()).toBe(true);
    expect(f.disk.has(image)).toBe(true);

    if (outcome === "external edit") f.disk.set(path, original + "external");
    if (outcome === "disabled" || outcome === "replaced")
      await f.gate.set(false);
    if (outcome === "replaced") {
      await f.gate.recheck();
      await f.gate.set(true);
    }
    if (outcome === "failed") fail(Error("listing unavailable"));
    else release([]);
    await pending;
    const result = await saving;
    expect(staged()).toBe(false);
    expect(f.io.copy).toHaveBeenCalledOnce();
    if (outcome === "valid") {
      expect(result).toMatch(/Exported/);
      expect(reads).toBeGreaterThanOrEqual(2);
      expect(approvals).toEqual([true]);
      expect(f.disk.get(path)).toContain("**Bold**");
      expect(f.disk.has(image)).toBe(true);
    } else {
      expect(result).toBeInstanceOf(Error);
      expect(approvals).toEqual([]);
      expect(f.disk.get(path)).toBe(
        original + (outcome === "external edit" ? "external" : ""),
      );
      expect(f.disk.has(image)).toBe(false);
      expect(state(f)).toEqual(prior);
      expect(f.gate.active()).toBe(
        outcome === "external edit" || outcome === "replaced",
      );
    }
  },
);

test("a recheck completed inside the final target read invalidates the captured bytes", async () => {
  const f = automaticFixture();
  await f.run("create");
  await f.gate.recheck();
  await f.gate.set(true);
  const original = f.disk.get(path)!;
  child(f, "<p>saved</p>");
  vi.clearAllMocks();
  const read = f.io.read;
  let raced = false;
  f.io.read = async (p) => {
    const bytes = await read(p);
    if (
      !raced &&
      p === path &&
      [...f.disk.keys()].some((p) => p.includes(".zon-tmp-"))
    ) {
      raced = true;
      await f.gate.recheck();
      f.disk.set(path, original + "external");
    }
    return bytes;
  };
  await expect(f.run("save")).rejects.toThrow(/changed/);
  expect(f.gate.active()).toBe(true);
  expect(f.disk.get(path)).toBe(original + "external");
  expect(f.io.move).not.toHaveBeenCalled();
});

test.each([
  "open",
  "renamed",
  "same filename",
  "gone",
  "duplicate",
  "stale editor",
  "changed options",
  "edited",
  "late conflict",
])(
  "status navigation rechecks the exact matched file without writing (%s)",
  async (change) => {
    const f = fixture();
    await f.run("create");
    const run = exporter({
      io: f.io,
      z: f.z,
      win: f.win,
      catalog: catalog(f.z, f.io),
      render,
    });
    const match = vi.fn();
    await run(f.item, "check", () => true, undefined, match);
    const [open] = match.mock.calls[0];
    expect(open.path).toBe(path);
    const original = f.disk.get(path)!;
    if (change === "gone" || change === "renamed" || change === "same filename")
      f.disk.delete(path);
    if (change === "renamed") f.disk.set("/v/Box/tile-paper.md", original);
    if (change === "duplicate" || change === "same filename")
      f.disk.set("/v/Other/item-paper.md", original);
    if (change === "changed options") {
      const get = f.z.Prefs.get;
      f.z.Prefs.get = (k) =>
        k === "obsidianlive.obsidianvaultname" ? "Elsewhere" : get(k);
    }
    if (change === "edited")
      f.disk.set(path, original.replace("Bold", "manual edit"));
    let current = true;
    const read = f.io.read;
    f.io.read = async (p) => {
      const bytes = await read(p);
      if (p === path && change === "stale editor") current = false;
      if (p === path && change === "late conflict")
        return new TextEncoder().encode(
          original.replace(f.item.key, "ZZZZ1234"),
        );
      return bytes;
    };
    f.disk.delete(connector);
    vi.clearAllMocks();
    const before = new Map(f.disk);
    const result = run(f.item, { open }, () => current);
    if (change === "open" || change === "edited") {
      await result;
      expect(f.z.launchURL).toHaveBeenCalledExactlyOnceWith(
        "obsidian://open?path=" + encodeURIComponent(path),
      );
    } else {
      await result.catch(() => {});
      expect(f.z.launchURL).not.toHaveBeenCalled();
    }
    expect(f.z.Prompt.confirm).not.toHaveBeenCalled();
    untouched(f, before);
  },
);

test.each(["save", "refresh"] as const)(
  "iCloud Drive updates (%s) overwrite in place without temp files or move while keeping backups and checks",
  async (action) => {
    const icloud =
      "/Users/example/Library/Mobile Documents/com~apple~CloudDocs/Vault";
    const note = icloud + "/Box/item-paper.md";
    const icloudConnector =
      icloud + "/.obsidian/plugins/obsidian-zotero-desktop-connector/data.json";
    const f = automaticFixture();
    for (const [k, v] of [...f.disk]) {
      if (k.startsWith("/v/")) {
        f.disk.delete(k);
        f.disk.set(icloud + k.slice(2), v);
      }
    }
    const baseStat = f.io.stat;
    f.io.stat = async (p: string) =>
      p === icloud ? { type: "directory", lastModified: 1, size: 1 } : baseStat(p);
    f.set("obsidianlive.sourcedir", icloud);
    f.disk.set(icloudConnector, settings(format));
    await f.run("create");
    expect(f.disk.has(note)).toBe(true);
    await f.gate.recheck();
    await f.gate.set(true);
    expect(f.gate.active()).toBe(true);
    child(f, "<p>Updated in iCloud</p>");
    vi.clearAllMocks();

    const text = await f.run(action);
    expect(text).toMatch(/Exported/);
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.io.writeUTF8).toHaveBeenCalledWith(
      note,
      expect.stringContaining("Updated in iCloud"),
      { mode: "overwrite", flush: true },
    );
    expect([...f.disk.keys()].some((k) => k.includes(".zon-tmp-"))).toBe(
      false,
    );
    expect(f.io.write).toHaveBeenCalledOnce();
    expect(f.disk.get(note)).toContain("Updated in iCloud");
  },
);

test("read-only check on pending Zotero changes skips conflict preview, while external edits still emit preview", async () => {
  const f = automaticFixture();
  await f.run("create");
  await f.gate.recheck();
  await f.gate.set(true);
  child(f, "<p>Unsaved to Obsidian yet</p>");
  f.preview.mockClear();

  await expect(f.run("check")).rejects.toThrow(/Changes pending/);
  expect(f.preview).not.toHaveBeenCalled();

  // Real external edit in Obsidian still emits conflict preview.
  f.disk.set(path, f.disk.get(path)!.replace("First", "External Obsidian edit"));
  await expect(f.run("check")).rejects.toThrow(/External edit/);
  expect(f.preview).toHaveBeenCalledOnce();
});
