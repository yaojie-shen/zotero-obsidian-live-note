import { expect, test, vi } from "vitest";
import { configFile, fullNote } from "../src/core/integration";
import { createRequire } from "node:module";
import { exporter, type Command } from "../src/native/export";
import { catalog } from "../src/native/catalog";
const { createDocument } = createRequire(import.meta.url)("@mixmark-io/domino");
import { toMarkdown } from "../src/core/markdown";
import {
  checkSync,
  finish,
  retained,
  importPattern,
} from "../src/core/persist";
import { render } from "../src/core/template";
import { context } from "../src/core/zotero-data";

const template = "blue/layout.md";
const format = {
  templatePath: template,
  outputPathTemplate: "blue/out/{{citekey}}.md",
  imageOutputPathTemplate: "blue/media/{{citekey}}/",
};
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
    repository: "arXiv",
    archiveID: "arXiv:123",
    date: "October 2021",
    extra: "",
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
    getTags: () => [{ tag: "primary" }, { tag: "demo" }],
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
      key: "SECOND",
      dateModified: "2020-01-01 12:00:00",
      getTags: () => [{ tag: "sample" }],
      getNote: () => "<p>Another child</p>",
    },
    3: { deleted: true },
    4: {
      isFileAttachment: () => true,
      isPDFAttachment: () => true,
      getFilePath: () => "/docs/A B.pdf",
      attachmentContentType: "application/pdf",
      getField: () => "Full text",
      getAnnotations: () => [
        { key: "ANN12345", annotationType: "image" },
        { key: "NOTIMAGE", annotationType: "highlight" },
      ],
    },
  };
  const z = {
    Profile: { dir: "/profile" },
    Prefs: {
      get: (name: string): string | undefined =>
        name === "mdbc.sourcedir" ? "/v" : undefined,
    },
    launchURL: vi.fn(),
    File: { pathToFile: (p: string) => ({ isSymlink: () => p === "/v/link" }) },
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
    [
      "/v/" + template,
      '{{title}} [Open in Zotero]({{desktopURI}}) {% persist "alpha" %}{% endpersist %}{% for n in notes %}{{n.note}}{% endfor %}{% for a in annotations %}![[{{a.imageRelativePath}}]]{% endfor %}{% persist "omega" %}{% endpersist %}',
    ],
    ["/cache/library/ANN12345.png", "image"],
  ]);
  disk.set("/v/" + configFile, JSON.stringify({ exportFormats: [format] }));
  const io = {
    getChildren: async () =>
      [...disk.keys()].filter((k) => k.startsWith("/v/") && k.endsWith(".md")),
    stat: async (p: string) => ({
      type: "regular",
      lastModified: 1,
      size: disk.get(p)?.length ?? 0,
    }),
    read: async (p: string) => new TextEncoder().encode(disk.get(p)),
    write: vi.fn(async (p: string, bytes: Uint8Array) => {
      disk.set(p, new TextDecoder().decode(bytes));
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
  const run = (action: Command | "check" | "save") =>
    execute(item, action, () => true);
  return { disk, io, run, z, fields, children };
}
const path = "/v/blue/out/paper.md";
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
test("retains custom blocks, mixed line endings and literal replacement tokens", () => {
  const src = '{% persist "omega" %}default{% endpersist %}';
  const original =
    "%% begin omega %%\r\n$& $1\n%% end omega %%\r\n%% begin custom %%x%% end custom %%";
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
      (k) => k.includes(".zon-tmp-") || k.startsWith("/v/blue/media"),
    ),
  ).toEqual([]);
});
test("full refresh verifies a backup, keeps mixed persist bytes and rejects external changes", async () => {
  const { disk, run, fields, z, io } = fixture();
  await run("create");
  const previous = disk
    .get(path)!
    .replace("%% begin omega %%", "%% begin omega %%private\r\n$1");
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
    await expect(run("create")).rejects.toThrow(/Unsafe|Symlink/);
  }
  fields.citationKey = "../other";
  await expect(run("create")).rejects.toThrow("citation key");
});
test("an import timestamp alone never causes replacement", () => {
  const raw = "%% begin omega %%test%% end omega %%";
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

type Setup = ReturnType<typeof fixture>;
const connector = "/v/" + configFile;
function configure(f: Setup, first: unknown) {
  f.disk.set(connector, JSON.stringify({ exportFormats: [first, format] }));
}
function child(f: Setup, text: string) {
  (f.children[1] as { getNote: () => string }).getNote = () => text;
}
function noWrites(f: Setup) {
  for (const op of [
    f.io.write,
    f.io.writeUTF8,
    f.io.makeDirectory,
    f.io.copy,
    f.io.move,
    f.io.remove,
  ])
    expect(op).not.toHaveBeenCalled();
}
function resetWrites(f: Setup) {
  for (const op of [
    f.io.write,
    f.io.writeUTF8,
    f.io.makeDirectory,
    f.io.copy,
    f.io.move,
    f.io.remove,
  ])
    op.mockClear();
}
const layouts = [
  {
    fmt: format,
    file: path,
    image: "/v/blue/media/paper/ANN12345.png",
    first: "alpha",
    last: "omega",
  },
  {
    fmt: {
      templatePath: "delta.md",
      outputPathTemplate: "other/set/record-{{citekey}}",
      imageOutputPathTemplate: "photos/{{itemType}}/tiny",
    },
    file: "/v/other/set/record-paper.md",
    image: "/v/photos/preprint/tiny/ANN12345.png",
    first: "left",
    last: "right",
  },
];
test.each(layouts)(
  "create, verify, save and refresh $file without moving it",
  async ({ fmt, file, image, first, last }) => {
    const f = fixture();
    const source = f.disk
      .get("/v/" + template)!
      .replaceAll("alpha", first)
      .replaceAll("omega", last);
    f.disk.delete("/v/" + template);
    f.disk.set("/v/" + fmt.templatePath, source);
    configure(f, fmt);
    const raw = f.disk.get(connector);
    await f.run("create");
    expect(f.disk.get(connector)).toBe(raw);
    expect(f.disk.get(image)).toBe("image");
    const original = f.disk.get(file)!;
    expect(original).toContain("Another child");
    expect(original).toContain("![[" + image.slice(3) + "]]");
    const mark = "%% begin " + last + " %%";
    const current = original.replace(mark, () => mark + "custom\n$&");
    f.disk.set(file, current);
    const { outputPathTemplate, ...rest } = fmt;
    configure(f, rest);
    resetWrites(f);
    expect(await f.run("check")).toContain("Verified");
    noWrites(f);
    child(f, html.replace("Sample", "Changed"));
    expect(await f.run("save")).toContain("Exported");
    const after = f.disk.get(file)!;
    expect(after).toBe(current.replace("## Sample", "## Changed"));
    expect(retained(after)).toEqual(retained(current));
    f.fields.title = "New title";
    configure(f, { ...fmt, outputPathTemplate: "elsewhere.md" });
    await f.run("refresh");
    expect(f.disk.get(file)).toContain("New title");
    expect(f.disk.has("/v/elsewhere.md")).toBe(false);
    expect(retained(f.disk.get(file)!)).toEqual(retained(current));
    expect(f.io.copy).not.toHaveBeenCalled();
    expect(f.disk.get("/v/" + fmt.templatePath)).toBe(source);
  },
);

test.each([
  undefined,
  "",
  "{",
  "null",
  "[]",
  "{}",
  '{"exportFormats":{"0":{}}}',
  '{"exportFormats":[]}',
  '{"exportFormats":[null,{}]}',
  '{"exportFormats":[false]}',
  '{"exportFormats":[[]]}',
])("missing or invalid settings %j leave all writes disabled", async (raw) => {
  const f = fixture();
  if (raw === undefined) f.disk.delete(connector);
  else f.disk.set(connector, raw);
  await expect(f.run("create")).rejects.toThrow("first export format");
  f.disk.set(path, "[Open in Zotero](zotero://select/library/items/AB123456)");
  await f.run("open");
  expect(f.z.launchURL).toHaveBeenCalledOnce();
  for (const action of ["check", "save", "refresh"] as const)
    await expect(f.run(action)).rejects.toThrow("first export format");
  noWrites(f);
  expect(f.z.Prompt.confirm).not.toHaveBeenCalled();
});
test.each(["templatePath", "outputPathTemplate", "imageOutputPathTemplate"])(
  "invalid first-format %s cannot fall back to the second",
  async (key) => {
    for (const bad of [
      null,
      undefined,
      0,
      true,
      [],
      {},
      "",
      "  ",
      "../bad",
      "/absolute",
      "link/x",
      "x//y",
      "a/ /b",
      "d/../../e",
      "file:///tmp",
      "%2e%2e/x",
      "x\\bad",
      "bad\u0000x",
      "{{ missing }}/name",
      "{{",
      "   /a",
    ]) {
      const f = fixture();
      configure(f, { ...format, [key]: bad });
      await expect(f.run("create")).rejects.toThrow(
        /Zotero Integration|Unsafe|Symlink/,
      );
      noWrites(f);
      expect(f.z.Prompt.confirm).not.toHaveBeenCalled();
    }
  },
);
test.each(["", "  ", "{% for %}", "{{ bad | absent }}", "%% begin one %%"])(
  "an unusable template cannot stage images or files (%s)",
  async (source) => {
    const f = fixture();
    f.disk.set("/v/" + template, source);
    await expect(f.run("create")).rejects.toThrow(/template|protected block/);
    noWrites(f);
  },
);
test("text-only exports use only the fields the action needs", async () => {
  const f = fixture();
  child(f, "<p>Initial</p>");
  configure(f, { templatePath: template });
  await expect(f.run("create")).rejects.toThrow("output file");
  noWrites(f);
  configure(f, {
    templatePath: template,
    outputPathTemplate: format.outputPathTemplate,
  });
  await f.run("create");
  configure(f, {
    templatePath: template,
    outputPathTemplate: 42,
    imageOutputPathTemplate: null,
  });
  f.fields.title = "Text only";
  await f.run("refresh");
  expect(f.disk.get(path)).toContain("Text only");
  child(f, "<p>Automatic</p>");
  await f.run("save");
  expect(f.disk.get(path)).toContain("Automatic");
  expect(f.io.copy).not.toHaveBeenCalled();
});
test("an image added later requires an explicit folder before backup or write", async () => {
  const f = fixture();
  child(f, "<p>Initial</p>");
  await f.run("create");
  resetWrites(f);
  const previous = f.disk.get(path);
  child(f, html);
  configure(f, { templatePath: template });
  for (const a of ["refresh", "save", "check"] as const)
    await expect(f.run(a)).rejects.toThrow("image folder");
  noWrites(f);
  expect(f.disk.get(path)).toBe(previous);
  configure(f, {
    templatePath: template,
    imageOutputPathTemplate: "delta/assets",
  });
  await f.run("save");
  expect(f.disk.get("/v/delta/assets/ANN12345.png")).toBe("image");
});
test("a second unavailable image prevents all copies", async () => {
  const f = fixture();
  const broken = html.replace("ANN12345", "BAD99999");
  child(f, html + broken);
  await expect(f.run("create")).rejects.toThrow(/missing image/i);
  noWrites(f);
});
test("conflicting output file and image directory paths fail before mkdir", async () => {
  for (const folder of ["blue/out/paper.md/sub", "blue/layout.md/folder"]) {
    const f = fixture();
    configure(f, { ...format, imageOutputPathTemplate: folder });
    await expect(f.run("create")).rejects.toThrow("path conflicts");
    noWrites(f);
  }
});
test("changing the format, template or vault during confirmation cancels creation", async () => {
  for (const key of ["format", "template", "vault"]) {
    const f = fixture();
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      if (key === "format")
        configure(f, { ...format, outputPathTemplate: "changed.md" });
      if (key === "template") f.disk.set("/v/" + template, "updated");
      if (key === "vault") f.z.Prefs.get = () => "/other";
      return 0;
    });
    if (key === "vault") expect(await f.run("create")).toBe("");
    else await expect(f.run("create")).rejects.toThrow("changed");
    noWrites(f);
  }
});
test("different names or order cannot authorize writes against an existing note", async () => {
  const f = fixture();
  await f.run("create");
  resetWrites(f);
  const saved = f.disk.get("/v/" + template)!;
  for (const edited of [
    saved.replaceAll("alpha", "beta"),
    saved
      .replaceAll("alpha", "other")
      .replaceAll("omega", "alpha")
      .replaceAll("other", "omega"),
  ]) {
    f.disk.set("/v/" + template, edited);
    for (const a of ["refresh", "save", "check"] as const)
      await expect(f.run(a)).rejects.toThrow("protected block");
    noWrites(f);
  }
});
test("quoted titles are valid YAML and remain literal in the body", async () => {
  const f = fixture();
  f.fields.title = 'An "example" title';
  f.disk.set(
    "/v/" + template,
    '---\ntitle: "{{title}}"\n---\n' + f.disk.get("/v/" + template),
  );
  await f.run("create");
  const text = f.disk.get(path)!;
  expect(text).toContain("title: " + JSON.stringify(f.fields.title));
  expect(text).toContain(f.fields.title + " [Open in Zotero]");
});

test("missing template files, broken config links and invalid frontmatter create no output", async () => {
  for (const problem of ["missing", "link", "yaml", "bad syntax"]) {
    const f = fixture();
    if (problem === "missing") f.disk.delete("/v/" + template);
    if (problem === "link")
      f.z.File.pathToFile = (p: string) => ({
        isSymlink: () => p === connector,
      });
    if (problem === "yaml")
      f.disk.set(
        "/v/" + template,
        "---\ntitle: value\n" + f.disk.get("/v/" + template),
      );
    if (problem === "bad syntax") f.disk.set("/v/" + template, "{% broken %}");
    await expect(f.run("create")).rejects.toThrow(
      /template|Symlink|frontmatter/,
    );
    noWrites(f);
  }
});

test("configuration changes after a successful export cannot redirect a matched note", async () => {
  const f = fixture();
  await f.run("create");
  const original = f.disk.get(path);
  resetWrites(f);
  f.fields.title = "Changed";
  for (const action of ["refresh", "check", "save"] as const) {
    for (const bad of [
      null,
      { templatePath: false },
      { ...format, templatePath: "/absolute" },
      { ...format, imageOutputPathTemplate: "link/unsafe" },
    ]) {
      configure(f, bad);
      await expect(f.run(action)).rejects.toThrow(/format|Unsafe|Symlink/);
    }
  }
  noWrites(f);
  expect(f.disk.get(path)).toBe(original);
});

test("a configured custom matcher still restricts qualified links", async () => {
  const f = fixture();
  await f.run("create");
  const prev = f.z.Prefs.get;
  f.z.Prefs.get = (k: string) =>
    k === "mdbc.filefilterstrategy"
      ? "customfileregexp"
      : k === "mdbc.filepattern"
        ? "^other"
        : prev(k);
  resetWrites(f);
  await expect(f.run("open")).rejects.toThrow(/No match/);
  await expect(f.run("save")).rejects.toThrow(/No match/);
  noWrites(f);
});

const layout = "/v/" + template;
const picture = layouts[0].image;
const openLink = "[Open in Zotero](zotero://select/library/items/AB123456)";
const plainLoop = "{% for n in notes %}{{n.note}}{% endfor %}";
function filterFirst(f: Setup) {
  Object.assign(f.children[1]!, { getTags: () => [{ tag: "omit" }] });
  f.disk.set(
    layout,
    f.disk
      .get(layout)!
      .replace(
        "{{n.note}}",
        '{% if not (n.tags | filterby("tag","equals","omit") | length) %}{{n.note}}{% endif %}',
      ),
  );
}
function baseline(f: Setup) {
  const state = [...f.disk].find(
    ([p]) => p.startsWith("/profile/") && p.endsWith(".json"),
  );
  return JSON.parse(state![1]);
}

test("a filtered annotation cannot enter the separate image loop or the baseline", async () => {
  const f = fixture();
  filterFirst(f);
  await f.run("create");
  expect(f.disk.get(path)).not.toMatch(/Sample|ANN12345/);
  expect(f.disk.get(path)).toContain("Another child");
  expect(f.disk.has(picture)).toBe(false);
  f.fields.title = "Revised";
  await f.run("refresh");
  expect(baseline(f).children).toEqual(["SECOND"]);
  resetWrites(f);
  child(f, html.replace("Sample", "Hidden revision"));
  expect(await f.run("save")).toContain("Verified");
  noWrites(f);
  Object.assign(f.children[2]!, { getNote: () => "<p>Visible revision</p>" });
  await f.run("save");
  expect(f.disk.get(path)).toContain("Visible revision");
  expect(f.disk.get(path)).not.toMatch(/Hidden revision|ANN12345/);
  expect(f.disk.has(picture)).toBe(false);
});

test("adding an image to an excluded note needs no folder and causes no export", async () => {
  const f = fixture();
  filterFirst(f);
  configure(f, {
    templatePath: template,
    outputPathTemplate: format.outputPathTemplate,
  });
  child(f, "<p>Hidden</p>");
  await f.run("create");
  resetWrites(f);
  child(f, html);
  await f.run("save");
  noWrites(f);
  expect(f.disk.get(path)).not.toContain("ANN12345");
});

const attached = '<p>Photograph<img data-attachment-key="IMG12345"></p>';
test("only the included child's file attachment is copied", async () => {
  const f = fixture();
  filterFirst(f);
  Object.assign(f.children[2]!, { getNote: () => attached });
  Object.assign(f.z.Items, {
    getByLibraryAndKeyAsync: async (_lib: number, key: string) =>
      key === "IMG12345"
        ? {
            parentID: 2,
            isFileAttachment: () => true,
            getFilePathAsync: async () => "/cache/photo.jpg",
          }
        : null,
  });
  f.disk.set("/cache/photo.jpg", "photo");
  await f.run("create");
  expect(f.disk.get(path)).toContain("![[blue/media/paper/IMG12345.jpg]]");
  expect(f.disk.get(picture.replace("ANN12345.png", "IMG12345.jpg"))).toBe(
    "photo",
  );
  expect(f.disk.has(picture)).toBe(false);
  expect(f.io.copy).toHaveBeenCalledOnce();
});
test("ambiguous selection, misplaced notes and missing embeds do not stage anything", async () => {
  for (const transform of [
    (s: string) => s.replace("{{n.note}}", "{{n.note | truncate(6)}}"),
    (s: string) => s.replace(plainLoop, "") + plainLoop,
    (s: string) => s.replace("![[{{a.imageRelativePath}}]]", ""),
  ]) {
    const f = fixture();
    f.disk.set(layout, transform(f.disk.get(layout)!));
    await expect(f.run("create")).rejects.toThrow();
    noWrites(f);
  }
});

test.each(["", "other"])(
  "reused image bytes changed to %j during confirmation",
  async (bytes) => {
    const f = fixture();
    f.disk.set(picture, "image");
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      f.disk.set(picture, bytes);
      return 0;
    });
    await expect(f.run("create")).rejects.toThrow();
    noWrites(f);
  },
);
test("stop on equal-size source replacement or a duplicate introduced at confirmation", async () => {
  for (const action of ["create", "refresh"] as const) {
    for (const race of ["image", "duplicate"]) {
      const f = fixture();
      if (action === "refresh") {
        await f.run("create");
        f.fields.title = "Revised";
        resetWrites(f);
      }
      f.z.Prompt.confirm.mockImplementationOnce(() => {
        if (race === "duplicate") f.disk.set("/v/extra.md", openLink);
        else
          f.disk.set(
            action === "create" ? "/cache/library/ANN12345.png" : picture,
            "other",
          );
        return 0;
      });
      await expect(f.run(action)).rejects.toThrow();
      noWrites(f);
    }
  }
});
test("recheck copied images and matches after staging and keep unrelated bytes", async () => {
  for (const race of ["image", "duplicate"]) {
    const f = fixture();
    f.io.writeUTF8.mockImplementationOnce(async (p, text) => {
      f.disk.set(p, text);
      if (race === "image") f.disk.set(picture, "other");
      else f.disk.set("/v/extra.md", openLink);
    });
    await expect(f.run("create")).rejects.toThrow();
    expect(f.disk.get(picture)).toBe(race === "image" ? "other" : undefined);
    expect(f.disk.has(path)).toBe(false);
    expect(f.io.move).not.toHaveBeenCalled();
  }
});

test("a fenced example cannot take a filename match", async () => {
  const f = fixture();
  child(f, "<p>First</p>");
  await f.run("create");
  const note = f.disk.get(path)!.slice(f.disk.get(path)!.indexOf("%% begin"));
  const example = "~~~md\n" + openLink + "\n~~~\n" + note;
  f.disk.delete(path);
  f.disk.set("/v/example.md", example);
  f.disk.set("/v/@paper.md", note);
  await f.run("check");
  child(f, "<p>Second</p>");
  await f.run("save");
  expect(f.disk.get("/v/example.md")).toBe(example);
  expect(f.disk.get("/v/@paper.md")).toContain("Second");
});
test("a list of citation keys cannot identify an export", async () => {
  const f = fixture();
  await f.run("create");
  f.disk.set(
    path,
    f.disk
      .get(path)!
      .replace(/^.*?%% begin/, "---\ncitekey: [paper, second]\n---\n%% begin"),
  );
  resetWrites(f);
  for (const action of ["check", "refresh", "save", "open"] as const)
    await expect(f.run(action)).rejects.toThrow();
  noWrites(f);
});

test("only executed persist tags can supply boundaries", async () => {
  const f = fixture();
  child(
    f,
    "<p>%% begin a %%user%% end a %%First%% begin b %%hand%% end b %%</p>",
  );
  f.disk.set(layout, "[Open in Zotero]({{desktopURI}}) {{notes[0].note}}");
  await expect(f.run("create")).rejects.toThrow(/protected block/);
  f.disk.set(
    path,
    openLink + " %% begin a %%user%% end a %%First%% begin b %%hand%% end b %%",
  );
  await expect(f.run("check")).rejects.toThrow();
  noWrites(f);
});
test("a modified template must match again before it can update the gap", async () => {
  const f = fixture();
  child(f, "<p>First</p>");
  await f.run("create");
  resetWrites(f);
  const original = f.disk.get(layout)!;
  child(f, "<p>Second</p>");
  for (const replacement of ["Constant text", "New heading\n" + plainLoop]) {
    f.disk.set(layout, original.replace(plainLoop, replacement));
    await expect(f.run("save")).rejects.toThrow();
    await expect(f.run("check")).rejects.toThrow();
    noWrites(f);
  }
  f.disk.set(layout, "Header\n" + original);
  await expect(f.run("save")).rejects.toThrow();
  noWrites(f);
  child(f, "<p>First</p>");
  await f.run("check");
  child(f, "<p>Third</p>");
  await f.run("save");
  expect(f.disk.get(path)).toContain("Third");
  expect(f.disk.get(path)).not.toContain("Header");
});
test("YAML repair cannot rewrite even a single protected byte", async () => {
  const block =
    '%% begin custom %%\nsummary: "a "quoted" value"\n# %% end custom %%';
  expect(() =>
    fullNote(
      "---\n# %% begin custom %%\n# %% end custom %%\n---\nnew",
      "---\n# " + block + "\n---\nold",
    ),
  ).toThrow();
  const f = fixture();
  child(f, "<p>First</p>");
  f.disk.set(path, openLink + "\n" + block);
  f.disk.set(
    layout,
    '---\n# {% persist "custom" %}{% endpersist %}\n---\n[Open in Zotero]({{desktopURI}})',
  );
  await expect(f.run("refresh")).rejects.toThrow(/frontmatter/);
  noWrites(f);
});

test("filter identical prose by tags and keep the visible annotation", async () => {
  const f = fixture();
  Object.assign(f.children[2]!, { getNote: () => html });
  f.disk.set(
    layout,
    f.disk
      .get(layout)!
      .replace(
        "{{n.note}}",
        '{% if not (n.tags | filterby("tag","equals","sample") | length) %}{{n.note | trim}}{% endif %}',
      ),
  );
  await f.run("create");
  expect(f.disk.get(path)!.match(/## Sample/g)).toHaveLength(1);
  expect(f.io.copy).toHaveBeenCalledOnce();
  child(f, html.replace("Sample", "Revised"));
  await f.run("save");
  expect(baseline(f).children).toEqual(["NOTE"]);
  expect(f.disk.get(path)).toContain("Revised");
  expect(f.disk.get(path)).not.toContain("## Sample");
  resetWrites(f);
  Object.assign(f.children[1]!, { getTags: () => [{ tag: "sample" }] });
  await expect(f.run("save")).rejects.toThrow();
  noWrites(f);
});
test("a child excluded during confirmation cannot be exported", async () => {
  const f = fixture();
  f.disk.set(
    layout,
    f.disk
      .get(layout)!
      .replace(
        "{{n.note}}",
        "{% if not (n.tags | length) %}{{n.note}}{% endif %}",
      ),
  );
  f.z.Prompt.confirm.mockImplementationOnce(() => {
    Object.assign(f.children[1]!, { getTags: () => [{ tag: "omit" }] });
    return 0;
  });
  await expect(f.run("create")).rejects.toThrow();
  noWrites(f);
});
test("reject images with a different parent, a misleading literal embed or a mismatched vault copy", async () => {
  for (const issue of [
    "wrong attachment",
    "wrong annotation",
    "literal",
    "collision",
  ]) {
    const f = fixture();
    if (issue === "wrong attachment") {
      child(f, attached);
      Object.assign(f.z.Items, {
        getByLibraryAndKeyAsync: async () => ({
          parentID: 2,
          isFileAttachment: () => true,
          getFilePathAsync: async () => "/cache/photo.jpg",
        }),
      });
      f.disk.set("/cache/photo.jpg", "photo");
    }
    if (issue === "wrong annotation")
      Object.assign(f.children[4]!, { key: "PDF12346" });
    if (issue === "literal")
      f.disk.set(
        layout,
        f.disk
          .get(layout)!
          .replace("{{a.imageRelativePath}}", picture.slice(3)),
      );
    if (issue === "collision") f.disk.set(picture, "other");
    await expect(f.run("create")).rejects.toThrow();
    noWrites(f);
  }
});
test("reuse an intact vault copy while the annotation cache is unavailable", async () => {
  const f = fixture();
  f.disk.set(picture, "image");
  f.disk.delete("/cache/library/ANN12345.png");
  await f.run("create");
  expect(await f.run("check")).toContain("Verified");
  expect(f.io.copy).not.toHaveBeenCalled();
  expect(f.disk.get(path)).toContain("![[" + picture.slice(3) + "]]");
});
test("a stale or legacy baseline needs a fresh comparison, even at the same path", async () => {
  for (const issue of ["identity", "legacy", "layout"]) {
    const f = fixture();
    child(f, "<p>First</p>");
    await f.run("create");
    child(f, "<p>Second</p>");
    await f.run("save");
    if (issue === "identity")
      f.disk.set(
        path,
        "---\ncitekey: paper\n---\n" + f.disk.get(path)!.replace(openLink, ""),
      );
    if (issue === "legacy") {
      const state = [...f.disk.keys()].find(
        (p) => p.startsWith("/profile/") && p.endsWith(".json"),
      )!;
      const { hash, children } = baseline(f);
      f.disk.set(state, JSON.stringify({ hash, children }));
    }
    if (issue === "layout") f.disk.set(layout, "Header\n" + f.disk.get(layout));
    const { item } = mock();
    const execute = exporter({
      io: f.io,
      z: f.z,
      render,
      win: { document: createDocument(), TextEncoder, TextDecoder, crypto },
      catalog: catalog(f.z, f.io),
    });
    resetWrites(f);
    child(f, "<p>Third</p>");
    await expect(execute(item, "save", () => true)).rejects.toThrow();
    noWrites(f);
    child(f, "<p>Second</p>");
    await execute(item, "check", () => true);
    child(f, "<p>Third</p>");
    await execute(item, "save", () => true);
    expect(f.disk.get(path)).toContain("Third");
  }
});
test("an old image destination cannot redirect automatic saves", async () => {
  const f = fixture();
  await f.run("create");
  resetWrites(f);
  configure(f, { ...format, imageOutputPathTemplate: "other/media" });
  child(f, html.replace("Sample", "Changed"));
  await expect(f.run("save")).rejects.toThrow();
  noWrites(f);
});
test("the two blocks must be real even if the source contains dormant tags", async () => {
  const f = fixture();
  child(f, "<p>First</p>");
  f.disk.set(
    layout,
    "{% if false %}" +
      f.disk.get(layout)! +
      "{% endif %}%% begin a %%%% end a %%" +
      plainLoop +
      "%% begin b %%%% end b %%",
  );
  await expect(f.run("create")).rejects.toThrow();
  noWrites(f);
});

test("a verified recipe survives restart and a changed template can be reconciled", async () => {
  const f = fixture();
  await f.run("create");
  child(f, html.replace("Sample", "Saved"));
  await f.run("save");
  const { item } = mock();
  const execute = exporter({
    io: f.io,
    z: f.z,
    render,
    win: { document: createDocument(), TextEncoder, TextDecoder, crypto },
    catalog: catalog(f.z, f.io),
  });
  child(f, html.replace("Sample", "Updated"));
  await execute(item, "save", () => true);
  expect(f.disk.get(path)).toContain("## Updated");
  f.disk.set(
    layout,
    f.disk.get(layout)!.replace(plainLoop, "Notes\n" + plainLoop),
  );
  await execute(item, "refresh", () => true);
  expect(f.disk.get(path)).toContain("Notes\n## Updated");
  child(f, html.replace("Sample", "Reconciled"));
  await execute(item, "save", () => true);
  expect(f.disk.get(path)).toContain("Notes\n## Reconciled");
});
test("a new file cannot claim a different item", async () => {
  for (const header of [
    "---\ncitekey: different\n---\n",
    openLink.replace("AB123456", "AB123457"),
  ]) {
    const f = fixture();
    f.disk.set(
      layout,
      f.disk.get(layout)!.replace(/^.*?{% persist/, header + "{% persist"),
    );
    await expect(f.run("create")).rejects.toThrow();
    noWrites(f);
  }
});

function reopened(f: Setup, preview = vi.fn()) {
  const { item } = mock();
  const execute = exporter({
    io: f.io,
    z: f.z,
    render,
    win: { document: createDocument(), TextEncoder, TextDecoder, crypto },
    catalog: catalog(f.z, f.io),
  });
  return (action: "check" | "save" | "refresh") =>
    execute(item, action, () => true, preview);
}
function swapTags(f: Setup) {
  Object.assign(f.children[1]!, { getTags: () => [] });
  Object.assign(f.children[2]!, { getTags: () => [{ tag: "omit" }] });
}

test.each(["check", "save"] as const)(
  "identical text cannot switch owners on %s or after reopening",
  async (action) => {
    const f = fixture();
    child(f, "<p>Another child</p>");
    filterFirst(f);
    await f.run("create");
    const original = new Map(f.disk);
    resetWrites(f);
    swapTags(f);
    await expect(f.run(action)).rejects.toThrow(/excluded/);
    const preview = vi.fn();
    const run = reopened(f, preview);
    for (const a of ["check", "save", "refresh"] as const)
      await expect(run(a)).rejects.toThrow(/excluded/);
    child(f, "<p>Different text</p>");
    await expect(f.run("save")).rejects.toThrow(/excluded/);
    await expect(run("save")).rejects.toThrow(/excluded/);
    expect(preview).not.toHaveBeenCalled();
    expect(f.disk).toEqual(original);
    noWrites(f);
  },
);
test("a changed filter cannot silently replace verified ownership, even with equal prose", async () => {
  const f = fixture();
  filterFirst(f);
  child(f, "<p>Another child</p>");
  await f.run("create");
  f.fields.title = "New title";
  await f.run("refresh");
  resetWrites(f);
  f.disk.set(
    layout,
    f.disk.get(layout)!.replace("if not (n.tags", "if (n.tags"),
  );
  const preview = vi.fn(),
    run = reopened(f, preview);
  await expect(run("check")).rejects.toThrow(/excluded/);
  child(f, "<p>Different text</p>");
  await expect(run("save")).rejects.toThrow(/excluded/);
  expect(preview).not.toHaveBeenCalled();
  noWrites(f);
});
test("first text in a selected blank alongside a sibling needs no manual rewrite", async () => {
  const f = fixture();
  child(f, "<p><br></p>");
  f.disk.set(
    path,
    openLink +
      " %% begin alpha %%%% end alpha %%Another child\n\n%% begin omega %%%% end omega %%",
  );
  expect(await f.run("check")).toContain("Verified");
  noWrites(f);
  child(f, "<p>First text</p>");
  await f.run("save");
  expect(f.disk.get(path)).toContain("First text\n\nAnother child");
  expect(baseline(f).children).toEqual(["NOTE", "SECOND"]);
  resetWrites(f);
  child(f, "<p></p>");
  await expect(f.run("save")).rejects.toThrow();
  noWrites(f);
});
test("a verified blank remains eligible when a sibling changes before its first edit", async () => {
  const f = fixture();
  child(f, "<p></p>");
  await f.run("create");
  Object.assign(f.children[2]!, { getNote: () => "<p>Revised</p>" });
  const run = reopened(f);
  await run("save");
  expect(baseline(f).children).toEqual(["NOTE", "SECOND"]);
  child(f, "<p>First text</p>");
  await run("save");
  expect(f.disk.get(path)).toContain("First text\n\nRevised");
});
test("a single unfiltered blank gets its first text and a newly added child can follow", async () => {
  const f = fixture();
  Object.assign(f.children[2]!, { deleted: true });
  child(f, "<p></p>");
  f.disk.set(
    path,
    openLink +
      " %% begin alpha %%%% end alpha %%%% begin omega %%%% end omega %%",
  );
  await f.run("check");
  noWrites(f);
  child(f, "<p>First</p>");
  await f.run("save");
  Object.assign(f.children[2]!, { deleted: false });
  await f.run("save");
  expect(f.disk.get(path)).toContain("First\n\nAnother child");
});
test("an excluded blank does not acquire ownership or images on its first edit", async () => {
  const f = fixture();
  filterFirst(f);
  child(f, "<p></p>");
  await f.run("create");
  expect(baseline(f).children).toEqual(["SECOND"]);
  resetWrites(f);
  child(f, html);
  expect(await reopened(f)("save")).toContain("Verified");
  expect(f.disk.has(picture)).toBe(false);
  noWrites(f);
});

test("closing and reopening after a read-only match preserves the original owner in this session", async () => {
  const f = fixture();
  filterFirst(f);
  child(f, "<p>Another child</p>");
  f.disk.set(
    path,
    openLink +
      " %% begin alpha %%%% end alpha %%Another child\n\n%% begin omega %%%% end omega %%",
  );
  await f.run("check");
  swapTags(f);
  const preview = vi.fn(),
    run = reopened(f, preview);
  await expect(run("check")).rejects.toThrow(/excluded/);
  child(f, "<p>Different</p>");
  await expect(run("save")).rejects.toThrow(/excluded/);
  expect(preview).not.toHaveBeenCalled();
  noWrites(f);
});

test("reconciliation requires a changed area, not newline changes or identical child text", async () => {
  const f = fixture();
  filterFirst(f);
  child(f, "<p>Another child</p>");
  await f.run("create");
  resetWrites(f);
  swapTags(f);
  f.disk.set(
    path,
    f.disk.get(path)!.replace("Another child", "\nAnother child"),
  );
  await expect(f.run("check")).rejects.toThrow(/excluded/);
  child(f, "<p>Reconciled</p>");
  f.disk.set(path, f.disk.get(path)!.replace("Another child", "Reconciled"));
  expect(await f.run("check")).toContain("Verified");
  noWrites(f);
  child(f, "<p>Next edit</p>");
  await f.run("save");
  expect(baseline(f).children).toEqual(["NOTE"]);
});

function coldCopy(f: Setup, group = false) {
  const g = fixture(group);
  g.disk.clear();
  for (const [k, v] of f.disk) g.disk.set(k, v);
  for (const id of [1, 2, 3]) Object.assign(g.children[id]!, f.children[id]);
  Object.assign(g.fields, f.fields);
  return g;
}
const quotedHeader = (s: string) => "> [!info] Source\n> > " + s + "\n\n";
const otherLink = openLink.replace(
  "library/items/AB123456",
  "groups/222/items/ZX987654",
);
const named = "/v/@paper.md",
  qualified = "/v/actual.md";
test.each([true, false])(
  "a conflicting callout cannot take a filename match, blank=%s",
  async (blank) => {
    const f = fixture();
    Object.assign(f.children[2]!, { deleted: true });
    child(f, blank ? "<p><br></p>" : "<p>Shared</p>");
    const gap =
      "%% begin alpha %%%% end alpha %%" +
      (blank ? "" : "Shared\n\n") +
      "%% begin omega %%%% end omega %%";
    const other = quotedHeader(otherLink) + gap;
    f.disk.set(named, other);
    for (const action of [
      "open",
      "check",
      "save",
      "refresh",
      "create",
    ] as const)
      await expect(f.run(action)).rejects.toThrow();
    noWrites(f);
    expect(f.z.launchURL).not.toHaveBeenCalled();
    f.disk.set(qualified, quotedHeader(openLink) + gap);
    expect(await f.run("check")).toContain("actual.md");
    noWrites(f);
    child(f, "<p>First edit</p>");
    await f.run("save");
    expect(f.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
    expect(f.disk.get(named)).toBe(other);
    const g = coldCopy(f);
    child(g, "<p>Second edit</p>");
    await g.run("save");
    expect(g.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
    expect(g.disk.get(qualified)).toContain("Second edit");
    expect(g.disk.get(named)).toBe(other);
  },
);
test("a group header outranks an unrelated personal filename even after a fresh scan", async () => {
  const f = fixture(true);
  child(f, "<p>Old</p>");
  await f.run("create");
  const raw = f.disk.get(path)!;
  f.disk.delete(path);
  const group = openLink.replace("library", "groups/222");
  const personal = raw.replace(group, quotedHeader(openLink));
  f.disk.set(named, personal);
  f.disk.set(qualified, raw.replace(group, quotedHeader(group)));
  resetWrites(f);
  await f.run("check");
  noWrites(f);
  child(f, "<p>New</p>");
  await f.run("save");
  expect(f.disk.get(named)).toBe(personal);
  expect(f.disk.get(qualified)).toContain("New");
});
test.each(["create", "refresh"] as const)(
  "a callout arriving during %s confirmation cancels every write",
  async (action) => {
    const f = fixture();
    if (action === "refresh") {
      await f.run("create");
      resetWrites(f);
      f.fields.title = "New title";
    }
    const original = f.disk.get(path);
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      f.disk.set(qualified, quotedHeader(openLink));
      return 0;
    });
    await expect(f.run(action)).rejects.toThrow();
    noWrites(f);
    expect(f.disk.get(path)).toBe(original);
    expect(f.disk.get(qualified)).toBe(quotedHeader(openLink));
  },
);
test("an ambiguous qualified target cannot hide a duplicate under a different label", async () => {
  const f = fixture();
  f.disk.set(
    qualified,
    quotedHeader(openLink.replace("Open in Zotero", "Reference")),
  );
  await expect(f.run("create")).rejects.toThrow();
  noWrites(f);
});

function profileFile(f: Setup) {
  return [...f.disk.keys()].find(
    (p) => p.startsWith("/profile/") && p.endsWith(".json"),
  )!;
}
async function recreateFixture() {
  const f = fixture();
  filterFirst(f);
  child(f, "<p>Another child</p>");
  await f.run("create");
  expect(baseline(f).children).toEqual(["SECOND"]);
  f.disk.delete(path);
  swapTags(f);
  resetWrites(f);
  return f;
}
test("a failed profile reservation cannot create Markdown under an old owner", async () => {
  const f = await recreateFixture(),
    state = profileFile(f);
  const old = new Map(f.disk);
  const write = f.io.writeUTF8.getMockImplementation()!;
  f.io.writeUTF8.mockImplementation(async (p, s) => {
    if (p === state) throw Error("reservation failed");
    await write(p, s);
  });
  await expect(f.run("create")).rejects.toThrow("reservation failed");
  expect(f.disk).toEqual(old);
  expect(f.io.move).not.toHaveBeenCalled();
  expect(f.io.copy).not.toHaveBeenCalled();
  const g = coldCopy(f);
  await g.run("create");
  expect(baseline(g).children).toEqual(["NOTE"]);
});
test.each(["create", "save"] as const)(
  "an interrupted %s cannot restore stale authority after the note moves",
  async (action) => {
    const f = await recreateFixture();
    if (action === "save") {
      await f.run("create");
      child(f, "<p>New text</p>");
      resetWrites(f);
    }
    const old = f.disk.get(path),
      state = profileFile(f);
    const write = f.io.writeUTF8.getMockImplementation()!;
    f.io.writeUTF8.mockImplementation(async (p, s) => {
      if (p === state && f.disk.get(path) !== old) throw Error("commit failed");
      await write(p, s);
    });
    await expect(f.run(action)).rejects.toThrow("commit failed");
    expect(f.io.move).toHaveBeenCalledOnce();
    expect(f.disk.get(path)).toContain(
      action === "save" ? "New text" : "Another child",
    );
    if (old)
      expect(
        [...f.disk].find(
          ([p]) => p.startsWith("/profile/") && p.endsWith(".md"),
        )?.[1],
      ).toBe(old);
    expect(baseline(f).pending).toBeTruthy();
    expect(baseline(f).hash).toBeUndefined();
    const g = coldCopy(f);
    filterFirst(g);
    Object.assign(g.children[2]!, {
      getTags: () => [],
      getNote: () => "<p>Former owner</p>",
    });
    const unchanged = new Map(g.disk);
    for (const a of ["check", "save", "refresh"] as const)
      await expect(g.run(a)).rejects.toThrow();
    noWrites(g);
    expect(g.disk).toEqual(unchanged);
    const h = coldCopy(f);
    await expect(h.run("save")).rejects.toThrow();
    expect(await h.run("check")).toContain("Verified");
    noWrites(h);
    child(h, "<p>Recovered</p>");
    await h.run("save");
    expect(baseline(h).children).toEqual(["NOTE"]);
    expect(baseline(h).pending).toBeUndefined();
  },
);
test("an equal aggregate cannot silently gain another participating owner", async () => {
  const f = fixture();
  filterFirst(f);
  child(f, "<p>Shared</p>");
  Object.assign(f.children[2]!, {
    getNote: () => "<p>Shared</p><p>Shared</p>",
  });
  await f.run("create");
  resetWrites(f);
  Object.assign(f.children[1]!, { getTags: () => [] });
  Object.assign(f.children[2]!, { getNote: () => "<p>Shared</p>" });
  for (const action of ["check", "save", "refresh"] as const)
    await expect(f.run(action)).rejects.toThrow();
  noWrites(f);
  expect(baseline(f).children).toEqual(["SECOND"]);
});

test.each(["indented opener", "indented closer"])(
  "list continuation %s cannot redirect first or cold Save",
  async (style) => {
    const f = fixture();
    const { item } = mock();
    const group = {
      ...item,
      id: 200,
      key: "ZX987654",
      libraryID: 2,
      getField: (k: string) => (k === "citationKey" ? "other" : ""),
    };
    const libraries = [
      { libraryID: 1, libraryType: "user" },
      { libraryID: 2, libraryType: "group", groupID: 222 },
    ];
    function bind(g: Setup) {
      Object.assign(g.z.Libraries, {
        getAll: () => libraries,
        get: (n: number) => libraries[n - 1],
      });
      Object.assign(g.children, { 100: item, 200: group });
      Object.assign(g.z.Items, { getAll: async (n: number) => [n * 100] });
    }
    bind(f);
    child(f, "<p>Shared</p>");
    Object.assign(f.children[2]!, { deleted: true });
    const gap =
      "\n\n%% begin alpha %%%% end alpha %%Shared\n\n%% begin omega %%%% end omega %%";
    const example =
      style === "indented opener"
        ? "- Example\n\n    ~~~md\n    " + openLink + "\n    ~~~"
        : "- Example\n\n  ~~~md\n  Code\n    ~~~";
    const wrong = example + "\n\n" + quotedHeader(otherLink) + gap;
    f.disk.set(named, wrong);
    const original = quotedHeader(openLink) + gap;
    f.disk.set(qualified, original);
    expect(await f.run("check")).toContain("actual.md");
    noWrites(f);
    child(f, "<p>First</p>");
    await f.run("save");
    expect(f.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
    expect(f.disk.get(named)).toBe(wrong);
    const g = coldCopy(f);
    bind(g);
    child(g, "<p>Second</p>");
    await g.run("save");
    expect(g.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
    expect(g.disk.get(named)).toBe(wrong);
    expect(g.disk.get(qualified)).toBe(original.replace("Shared", "Second"));
    const single = fixture();
    bind(single);
    single.disk.set(named, wrong);
    await expect(single.run("open")).rejects.toThrow();
    expect(single.z.launchURL).not.toHaveBeenCalled();
    noWrites(single);
  },
);

test.each(["create", "save"] as const)(
  "a failed %s move restores the exact prior state",
  async (action) => {
    const f = await recreateFixture();
    if (action === "save") {
      await f.run("create");
      child(f, "<p>Changed</p>");
      resetWrites(f);
    }
    const state = profileFile(f),
      old = f.disk.get(state),
      note = f.disk.get(path);
    f.io.move.mockImplementationOnce(async () => {
      expect(baseline(f).pending).toBeTruthy();
      throw Error("move failed");
    });
    await expect(f.run(action)).rejects.toThrow("move failed");
    expect(f.disk.get(state)).toBe(old);
    expect(f.disk.get(path)).toBe(note);
    expect([...f.disk.keys()].some((p) => p.includes(".zon-tmp-"))).toBe(false);
    const next = coldCopy(f);
    await next.run(action);
    expect(baseline(next).children).toEqual(["NOTE"]);
  },
);

test("an error reported after the move keeps the actual image, note and pending record", async () => {
  const f = fixture();
  const move = f.io.move.getMockImplementation()!;
  f.io.move.mockImplementationOnce(async (from, to, opts) => {
    await move(from, to, opts);
    throw Error("late move error");
  });
  await expect(f.run("create")).rejects.toThrow();
  expect(f.disk.get(path)).toContain("ANN12345.png");
  expect(f.disk.get(picture)).toBe("image");
  expect(baseline(f).pending).toBeTruthy();
  const g = coldCopy(f);
  await expect(g.run("save")).rejects.toThrow();
  expect(await g.run("check")).toContain("Verified");
  noWrites(g);
});
test("a competing state change at confirmation, staging or finalization is never overwritten", async () => {
  for (const when of ["confirmation", "stage", "commit"]) {
    const f = await recreateFixture(),
      state = profileFile(f);
    const competing = JSON.stringify({ pending: "other transaction" });
    if (when === "confirmation")
      f.z.Prompt.confirm.mockImplementationOnce(() => {
        f.disk.set(state, competing);
        return 0;
      });
    if (when === "stage") {
      const write = f.io.writeUTF8.getMockImplementation()!;
      f.io.writeUTF8.mockImplementation(async (p, s) => {
        await write(p, s);
        if (p.includes(".zon-tmp-")) f.disk.set(state, competing);
      });
    }
    if (when === "commit") {
      const move = f.io.move.getMockImplementation()!;
      f.io.move.mockImplementationOnce(async (from, to, opts) => {
        await move(from, to, opts);
        f.disk.set(state, competing);
      });
    }
    await expect(f.run("create")).rejects.toThrow();
    if (when === "confirmation") noWrites(f);
    expect(f.disk.has(path)).toBe(when === "commit");
    expect(f.disk.get(state)).toBe(competing);
    expect([...f.disk.keys()].some((p) => p.includes(".zon-tmp-"))).toBe(false);
  }
});
test("an equal gap cannot transfer a paragraph between the same two keys", async () => {
  const f = fixture();
  child(f, "<p>A</p><p>B</p>");
  Object.assign(f.children[2]!, { getNote: () => "<p>C</p>" });
  await f.run("create");
  const g = coldCopy(f);
  child(g, "<p>A</p>");
  Object.assign(g.children[2]!, { getNote: () => "<p>B</p><p>C</p>" });
  for (const a of ["check", "save", "refresh"] as const)
    await expect(g.run(a)).rejects.toThrow(/excluded/);
  noWrites(g);
});
test("an unrelated creator during staging cannot reactivate a deleted note's state", async () => {
  const f = await recreateFixture();
  const write = f.io.writeUTF8.getMockImplementation()!;
  f.io.writeUTF8.mockImplementation(async (p, s) => {
    await write(p, s);
    if (p.includes(".zon-tmp-")) f.disk.set(path, "competing note");
  });
  await expect(f.run("create")).rejects.toThrow();
  expect(f.io.move).not.toHaveBeenCalled();
  expect(f.disk.get(path)).toBe("competing note");
  expect(baseline(f).pending).toBeTruthy();
});

test("a rejected redistribution cannot authorize a later edit in this session", async () => {
  const f = fixture();
  filterFirst(f);
  child(f, "<p>Shared</p>");
  Object.assign(f.children[2]!, {
    getNote: () => "<p>Shared</p><p>Shared</p>",
  });
  await f.run("create");
  resetWrites(f);
  Object.assign(f.children[1]!, { getTags: () => [] });
  Object.assign(f.children[2]!, { getNote: () => "<p>Shared</p>" });
  await expect(f.run("check")).rejects.toThrow(/excluded/);
  Object.assign(f.children[1]!, { getTags: () => [{ tag: "omit" }] });
  await expect(f.run("save")).rejects.toThrow(/excluded/);
  noWrites(f);
  Object.assign(f.children[2]!, {
    getNote: () => "<p>Shared</p><p>Shared</p>",
  });
  expect(await f.run("check")).toContain("Verified");
  noWrites(f);
  Object.assign(f.children[2]!, { getNote: () => "<p>Revised</p>" });
  await f.run("save");
  expect(f.disk.get(path)).toContain("Revised");
});

test("a pending write cannot recover by identical bytes under a different owner", async () => {
  const f = await recreateFixture(),
    state = profileFile(f);
  const write = f.io.writeUTF8.getMockImplementation()!;
  f.io.writeUTF8.mockImplementation(async (p, s) => {
    if (p === state && f.disk.has(path)) throw Error("final write failed");
    await write(p, s);
  });
  await expect(f.run("create")).rejects.toThrow("final write failed");
  const g = coldCopy(f);
  filterFirst(g);
  Object.assign(g.children[2]!, { getTags: () => [] });
  await expect(g.run("check")).rejects.toThrow();
  await expect(g.run("save")).rejects.toThrow();
  noWrites(g);
  expect(baseline(g).pending).toBeTruthy();
});

const codeExamples = [
  ["lone list marker", "-\n    ~~~md\n  LINK\n    ~~~"],
  ["second empty item", "- Example\n-\n    ~~~md\n  LINK\n    ~~~"],
  ["thematic break", "* * *\n\n    LINK"],
  ["quoted break", "> * * *\n>\n>     LINK"],
  [
    "nested ordered item",
    "1. Outer\n\n   +\n       ~~~md\n     LINK\n       ~~~",
  ],
  ["tabbed item", "+\n\t~~~md\n  LINK\n\t~~~"],
  [
    "nested quote and list",
    "> > 1) Outer\n> >\n> >    *\n> >        \x60\x60\x60md\n> >      LINK\n> >        \x60\x60\x60",
  ],
  ["mixed break indentation", "> _  _  _\n>\n> \t  LINK"],
] as const;

function withLibraries(f: Setup, group: boolean) {
  const { item } = mock(group);
  const alternative = {
    ...item,
    id: 200,
    key: "ZX987654",
    libraryID: 2,
    getField: (name: string) => (name === "citationKey" ? "other" : ""),
  };
  const libraries = [
    {
      libraryID: 1,
      libraryType: group ? "group" : "user",
      groupID: group ? 222 : undefined,
    },
    {
      libraryID: 2,
      libraryType: group ? "user" : "group",
      groupID: group ? undefined : 222,
    },
  ];
  Object.assign(f.z.Libraries, {
    getAll: () => libraries,
    get: (n: number) => libraries[n - 1],
  });
  Object.assign(f.children, { 100: item, 200: alternative });
  Object.assign(f.z.Items, { getAll: async (n: number) => [n * 100] });
  return f;
}

test.each(codeExamples)(
  "only the real file changes beside a %s example",
  async (_, source) => {
    for (const group of [false, true])
      for (const scenario of ["filename", "yaml", "qualified", "conflict"]) {
        const f = withLibraries(fixture(group), group);
        const blank = scenario === "yaml";
        Object.assign(f.children[2]!, { deleted: true });
        child(f, blank ? "<p><br></p>" : "<p>Shared</p>");
        const link = group
          ? openLink.replace("library", "groups/222")
          : openLink;
        const other = group
          ? openLink.replace("AB123456", "ZX987654")
          : otherLink;
        const example = source.replace("LINK", link);
        const header = (id: string) => "---\ncitekey: " + id + "\n---\n";
        const file = (prefix: string, body: string) =>
          prefix +
          "\n\n%% begin alpha %%%% end alpha %%" +
          (body ? body + "\n\n" : "") +
          "%% begin omega %%%% end omega %%";
        const fallback = scenario === "filename" || blank;
        const real = fallback ? named : qualified,
          decoy = fallback ? qualified : named;
        const good = fallback
          ? (blank ? header("paper") : "") + "Reference"
          : example + "\n\n" + quotedHeader(link);
        const bad =
          (blank ? header("unrelated") : "") +
          example +
          (fallback ? "" : "\n\n" + quotedHeader(other));
        const shared = blank ? "" : "Shared";
        const untouched = file(bad, shared);
        f.disk.set(decoy, untouched);
        if (scenario !== "conflict") f.disk.set(real, file(good, shared));
        if (scenario === "conflict") {
          for (const a of [
            "open",
            "check",
            "save",
            "refresh",
            "create",
          ] as const)
            await expect(f.run(a)).rejects.toThrow();
          expect(f.z.launchURL).not.toHaveBeenCalled();
          noWrites(f);
          const g = withLibraries(coldCopy(f, group), group);
          child(g, "<p>Second</p>");
          await expect(g.run("save")).rejects.toThrow();
          noWrites(g);
          expect(g.disk.get(decoy)).toBe(untouched);
          continue;
        }
        const before = new Map(f.disk);
        await f.run("open");
        expect(f.z.launchURL).toHaveBeenCalledWith(
          "obsidian://open?path=" + encodeURIComponent(real),
        );
        expect(await f.run("check")).toContain("Verified");
        noWrites(f);
        expect(f.disk).toEqual(before);
        const vault = (t: Setup) =>
          [...t.disk].filter(([p]) => p.startsWith("/v/")).sort();
        for (const text of ["First", "Second"]) {
          const run =
            text === "First" ? f : withLibraries(coldCopy(f, group), group);
          child(run, "<p>" + text + "</p>");
          expect(await run.run("save")).toContain("Exported");
          expect(run.io.move.mock.calls.map((row) => row[1])).toEqual([real]);
          before.set(real, file(good, text));
          expect(vault(run)).toEqual(
            [...before].filter(([p]) => p.startsWith("/v/")).sort(),
          );
          expect(run.disk.get(decoy)).toBe(untouched);
        }
      }
  },
);

async function storedSibling() {
  const f = fixture();
  Object.assign(f.children[1]!, { deleted: true });
  await f.run("create");
  resetWrites(f);
  Object.assign(f.children[1]!, { deleted: false });
  child(f, "<p><br></p>");
  return f;
}
test("a new selected blank joins an unchanged sibling on a read-only check", async () => {
  const f = await storedSibling();
  const before = new Map(f.disk);
  expect(await f.run("check")).toContain("Verified");
  noWrites(f);
  expect(f.disk).toEqual(before);
  expect(baseline(f).children).toEqual(["SECOND"]);
  child(f, "<p>First text</p>");
  await f.run("save");
  expect(f.disk.get(path)).toBe(
    before.get(path)!.replace("Another child", "First text\n\nAnother child"),
  );
  expect(baseline(f).children).toEqual(["NOTE", "SECOND"]);
  const g = coldCopy(f);
  child(g, "<p>Second text</p>");
  await g.run("save");
  expect(g.disk.get(path)).toBe(
    f.disk.get(path)!.replace("First text", "Second text"),
  );
});
test("new blanks cannot bypass absent, rejected or pending ownership evidence", async () => {
  for (const mode of [
    "missing digest",
    "rejected",
    "pending",
    "changed template",
    "changed area",
  ]) {
    const f = await storedSibling();
    if (mode === "missing digest") {
      const state = baseline(f);
      delete state.ownership;
      f.disk.set(profileFile(f), JSON.stringify(state));
    }
    if (mode === "rejected") {
      child(f, "<p>Another child</p>");
      Object.assign(f.children[2]!, { getNote: () => "<p></p>" });
      await expect(f.run("check")).rejects.toThrow(/excluded/);
      child(f, "<p><br></p>");
      Object.assign(f.children[2]!, { getNote: () => "<p>Another child</p>" });
    }
    if (mode === "pending") {
      const state = profileFile(f);
      f.disk.delete(path);
      Object.assign(f.children[1]!, { deleted: true });
      const write = f.io.writeUTF8.getMockImplementation()!;
      f.io.writeUTF8.mockImplementation(async (p, s) => {
        if (p === state && f.disk.has(path)) throw Error("profile failure");
        await write(p, s);
      });
      await expect(f.run("create")).rejects.toThrow("profile failure");
      expect(baseline(f).pending).toBeTruthy();
      Object.assign(f.children[1]!, { deleted: false });
      resetWrites(f);
    }
    if (mode === "changed template")
      f.disk.set(layout, "Header\n" + f.disk.get(layout));
    if (mode === "changed area")
      f.disk.set(
        path,
        f.disk.get(path)!.replace("Another child", "\nAnother child"),
      );
    const before = new Map(f.disk);
    await expect(f.run("check")).rejects.toThrow();
    noWrites(f);
    expect(f.disk).toEqual(before);
  }
});
test("an additional blank cannot conceal redistribution between previous owners", async () => {
  const f = fixture();
  child(f, "<p>A</p><p>B</p>");
  Object.assign(f.children[2]!, { getNote: () => "<p>C</p>" });
  await f.run("create");
  const g = coldCopy(f);
  child(g, "<p>A</p>");
  Object.assign(g.children[2]!, { getNote: () => "<p>B</p><p>C</p>" });
  g.children[3] = {
    id: 3,
    key: "THIRD",
    getNote: () => "<p><br></p>",
    getTags: () => [],
  };
  const before = new Map(g.disk);
  await expect(g.run("check")).rejects.toThrow(/excluded/);
  await expect(g.run("save")).rejects.toThrow(/excluded/);
  noWrites(g);
  expect(g.disk).toEqual(before);
});
test("excluded blanks never join the prior comparison", async () => {
  const f = fixture();
  filterFirst(f);
  Object.assign(f.children[1]!, { deleted: true });
  await f.run("create");
  resetWrites(f);
  Object.assign(f.children[1]!, { deleted: false });
  child(f, "<p></p>");
  const before = new Map(f.disk);
  await f.run("check");
  child(f, html);
  await f.run("save");
  expect(f.disk).toEqual(before);
  expect(baseline(f).children).toEqual(["SECOND"]);
  noWrites(f);
});

function useItemExpression(f: Setup) {
  const get = f.z.Prefs.get;
  f.z.Prefs.get = (k) =>
    k === "mdbc.matchstrategy"
      ? "zotitemkey"
      : k === "mdbc.zotkeyregexp"
        ? "(?:## Item ID:|[*][*]identifier:[*][*]) ([A-Z0-9]+)"
        : get(k);
  return f;
}
function htmlAnchor(s: string) {
  return '<a href="' + s.slice(s.indexOf("(") + 1, -1) + '">Open in Zotero</a>';
}
function identityFile(header: string, text: string) {
  return (
    header +
    "\n\n%% begin alpha %%%% end alpha %%" +
    (text ? text + "\n\n" : "") +
    "%% begin omega %%%% end omega %%"
  );
}
test.each(["anchor", "block", "mixed", "heading", "bold", "yaml"])(
  "conflicting %s never authorizes first or cold writes",
  async (mode) => {
    const configure = (f: Setup) =>
      mode === "heading" || mode === "bold" ? useItemExpression(f) : f;
    for (const group of [false, true])
      for (const initial of ["", "Shared"]) {
        const f = configure(withLibraries(fixture(group), group));
        child(f, initial ? "<p>Shared</p>" : "<p><br></p>");
        Object.assign(f.children[2]!, { deleted: true });
        const own = group
          ? openLink.replace("library", "groups/222")
          : openLink;
        const foreign = group
          ? openLink.replace("AB123456", "ZX987654")
          : otherLink;
        const anchor = htmlAnchor(foreign);
        const prefix = "---\ncitekey: paper\n---\n";
        const conflict = (
          {
            anchor: quotedHeader(anchor),
            block: "<div>" + anchor + "</div>",
            mixed: quotedHeader(own) + anchor,
            heading: prefix + "## Item ID: ZX987654",
            bold: prefix + "**identifier:** ZX987654",
            yaml: "---\ncitekey: other\n---\n" + quotedHeader(own),
          } as Record<string, string>
        )[mode];
        const original = identityFile(conflict, initial);
        f.disk.set(named, original);
        const before = new Map(f.disk);
        for (const a of ["open", "check", "save", "refresh", "create"] as const)
          await expect(f.run(a)).rejects.toThrow();
        expect(f.z.launchURL).not.toHaveBeenCalled();
        noWrites(f);
        child(f, "<p>First</p>");
        await expect(f.run("save")).rejects.toThrow();
        const g = configure(withLibraries(coldCopy(f, group), group));
        child(g, "<p>Second</p>");
        await expect(g.run("save")).rejects.toThrow();
        noWrites(f);
        noWrites(g);
        expect(f.disk).toEqual(before);
        expect(g.disk).toEqual(before);
        if (mode === "mixed" || mode === "yaml") continue;
        // A different file has an unambiguous qualified link for this parent.
        const h = configure(withLibraries(coldCopy(f, group), group));
        child(h, initial ? "<p>Shared</p>" : "<p><br></p>");
        const header = quotedHeader(own);
        h.disk.set(qualified, identityFile(header, initial));
        await h.run("open");
        expect(h.z.launchURL).toHaveBeenCalledWith(
          "obsidian://open?path=" + encodeURIComponent(qualified),
        );
        await h.run("check");
        noWrites(h);
        for (const text of ["First", "Second"]) {
          const t =
            text === "First"
              ? h
              : configure(withLibraries(coldCopy(h, group), group));
          child(t, "<p>" + text + "</p>");
          await t.run("save");
          expect(t.io.move.mock.calls.map((row) => row[1])).toEqual([
            qualified,
          ]);
          expect(t.disk.get(qualified)).toBe(identityFile(header, text));
          expect(t.disk.get(named)).toBe(original);
        }
      }
  },
);
test.each(["## Item ID:", "**identifier:**"])(
  "configured %s keeps its actual Markdown source",
  async (prefix) => {
    const f = useItemExpression(fixture());
    Object.assign(f.children[2]!, { deleted: true });
    child(f, "<p>Shared</p>");
    const header = prefix + " AB123456";
    f.disk.set(qualified, identityFile(header, "Shared"));
    const example = identityFile("~~~md\n" + header + "\n~~~", "Shared");
    f.disk.set("/v/example.md", example);
    expect(await f.run("check")).toContain("actual.md");
    noWrites(f);
    for (const text of ["First", "Second"]) {
      const g = text === "First" ? f : useItemExpression(coldCopy(f));
      child(g, "<p>" + text + "</p>");
      await g.run("save");
      expect(g.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
      expect(g.disk.get(qualified)).toBe(identityFile(header, text));
      expect(g.disk.get("/v/example.md")).toBe(example);
    }
  },
);
test.each(["create", "refresh"] as const)(
  "a new HTML destination blocks %s after confirmation",
  async (action) => {
    for (const group of [false, true]) {
      const f = withLibraries(fixture(group), group);
      if (action === "refresh") {
        await f.run("create");
        resetWrites(f);
        f.fields.title = "Changed";
      }
      const link = group ? openLink.replace("library", "groups/222") : openLink;
      const duplicate = quotedHeader(htmlAnchor(link));
      const before = new Map(f.disk);
      f.z.Prompt.confirm.mockImplementationOnce(() => {
        f.disk.set(qualified, duplicate);
        return 0;
      });
      await expect(f.run(action)).rejects.toThrow();
      noWrites(f);
      before.set(qualified, duplicate);
      expect(f.disk).toEqual(before);
    }
  },
);

test("a disabled filename match never turns a conflicting named anchor into permission to create", async () => {
  const f = useItemExpression(fixture());
  f.disk.set(named, identityFile(quotedHeader(htmlAnchor(otherLink)), ""));
  const before = new Map(f.disk);
  for (const a of ["open", "check", "save", "refresh", "create"] as const)
    await expect(f.run(a)).rejects.toThrow();
  noWrites(f);
  expect(f.disk).toEqual(before);
});

test.each(["create", "refresh"] as const)(
  "formatted item evidence appearing during %s cannot create a second target",
  async (action) => {
    const f = useItemExpression(fixture());
    if (action === "refresh") {
      await f.run("create");
      resetWrites(f);
      f.fields.title = "Revised";
    }
    const before = new Map(f.disk),
      duplicate = "## Item ID: AB123456";
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      f.disk.set(qualified, duplicate);
      return 0;
    });
    await expect(f.run(action)).rejects.toThrow();
    noWrites(f);
    before.set(qualified, duplicate);
    expect(f.disk).toEqual(before);
  },
);

test.each(["property", "select URI", "repeated definition"])(
  "%s can veto fallback and late duplication without selecting a file",
  async (kind) => {
    for (const group of [false, true]) {
      const make = (f: Setup) => {
        const get = f.z.Prefs.get;
        if (kind === "property")
          f.z.Prefs.get = (k) =>
            k === "mdbc.matchstrategy"
              ? "zotitemkey"
              : k === "mdbc.zotkeyregexp"
                ? "identifier: ([A-Z0-9]+)"
                : get(k);
        return withLibraries(f, group);
      };
      const header = (own: boolean) => {
        const key = own ? "AB123456" : "ZX987654";
        const uri =
          "zotero://select/" +
          (own === group ? "groups/222" : "library") +
          "/items/" +
          key;
        if (kind === "repeated definition")
          return "[src]: https://example.org\n[SRC]: " + uri;
        return (
          "---\n" +
          (own ? "" : "citekey: paper\n") +
          (kind === "property" ? "identifier: " + key : "source: " + uri) +
          "\n---\nSource"
        );
      };
      const f = make(fixture(group));
      child(f, "<p>Initial</p>");
      Object.assign(f.children[2]!, { deleted: true });
      f.disk.set(named, identityFile(header(false), "Initial"));
      const before = new Map(f.disk);
      for (const a of ["open", "check", "refresh"] as const)
        await expect(f.run(a)).rejects.toThrow();
      child(f, "<p>First</p>");
      await expect(f.run("save")).rejects.toThrow();
      const g = make(coldCopy(f, group));
      child(g, "<p>Cold</p>");
      await expect(g.run("save")).rejects.toThrow();
      for (const t of [f, g]) {
        noWrites(t);
        expect(t.z.launchURL).not.toHaveBeenCalled();
        expect(t.disk).toEqual(before);
      }
      for (const action of ["create", "refresh"] as const) {
        const t = make(fixture(group));
        if (action === "refresh")
          t.disk.set(
            named,
            identityFile("---\ncitekey: paper\n---\nSource", "Initial"),
          );
        const initial = new Map(t.disk),
          duplicate = identityFile(header(true), "Initial");
        t.z.Prompt.confirm.mockImplementationOnce(() => {
          t.disk.set(qualified, duplicate);
          return 0;
        });
        await expect(t.run(action)).rejects.toThrow();
        expect(t.z.Prompt.confirm).toHaveBeenCalledOnce();
        initial.set(qualified, duplicate);
        noWrites(t);
        expect(t.disk).toEqual(initial);
      }
    }
  },
);

const webPattern =
  "https://www[.]zotero[.]org/(?:groups/222|users/111)/items/([A-Z0-9]{8})";
function useWebPattern(
  f: Setup,
  group: boolean,
  pattern: string,
  filter?: string,
) {
  withLibraries(f, group);
  const get = f.z.Prefs.get;
  const settings: Record<string, string> = {
    "mdbc.matchstrategy": "zotitemkey",
    "mdbc.zotkeyregexp": pattern,
  };
  if (filter) {
    settings["mdbc.filefilterstrategy"] = "customfileregexp";
    settings["mdbc.filepattern"] = filter;
  }
  f.z.Prefs.get = (k) => settings[k] ?? get(k);
  return f;
}

test.each([
  ["titled", '[Zotero item](URL "Source")', webPattern],
  ["trailing space", "[Zotero item](URL )", webPattern],
  ["angle", "[Zotero item](<URL>)", webPattern],
  ["reference", "[Zotero item][src]\n\n[src]: URL", webPattern],
  ["default", '[Zotero item](URL "Source")', ""],
  ["shadowed reference", "[a]: https://example.org\n[A]: URL", webPattern],
])(
  "%s destination blocks conflicting fallback, competing files and confirmation duplicates",
  async (_, syntax, pattern) => {
    for (const group of [false, true]) {
      const url = (own: boolean) =>
        "https://www.zotero.org/" +
        (group === own ? "groups/222" : "users/111") +
        "/items/" +
        (own ? "AB123456" : "ZX987654");
      const link = (own: boolean) => syntax.replace("URL", url(own));
      const yaml = "---\ncitekey: paper\n---\n";
      const setup = (f = fixture(group)) => useWebPattern(f, group, pattern);
      for (const initial of ["", "Shared"]) {
        for (const competing of [false, true]) {
          const f = setup();
          Object.assign(f.children[2]!, { deleted: true });
          child(f, initial ? "<p>Shared</p>" : "<p><br></p>");
          f.disk.set(
            named,
            identityFile(yaml + (competing ? "Source" : link(false)), initial),
          );
          f.disk.set(
            qualified,
            identityFile(competing ? link(true) : "Unrelated", initial),
          );
          const original = new Map(f.disk);
          for (const action of ["open", "check", "refresh"] as const)
            await expect(f.run(action)).rejects.toThrow();
          expect(f.z.launchURL).not.toHaveBeenCalled();
          child(f, "<p>First π</p>");
          await expect(f.run("save")).rejects.toThrow();
          const cold = setup(coldCopy(f, group));
          child(cold, "<p>Second π</p>");
          await expect(cold.run("save")).rejects.toThrow();
          for (const t of [f, cold]) {
            noWrites(t);
            expect(t.disk).toEqual(original);
          }
        }
      }
      for (const action of ["create", "refresh"] as const) {
        const f = setup();
        if (action === "refresh")
          f.disk.set(named, identityFile(yaml + "Source", "Shared"));
        const before = new Map(f.disk),
          arriving = identityFile(link(true), "Shared");
        f.z.Prompt.confirm.mockImplementationOnce(() => {
          f.disk.set(qualified, arriving);
          return 0;
        });
        await expect(f.run(action)).rejects.toThrow();
        expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
        before.set(qualified, arriving);
        noWrites(f);
        expect(f.disk).toEqual(before);
      }
    }
  },
);

test("a real personal source match survives cold Save and the configured filename filter", async () => {
  for (const filter of [undefined, "^actual[.]md$"]) {
    const configure = (f: Setup) => {
      Object.assign(f.z, { Users: { getCurrentUserID: () => 111 } });
      return useWebPattern(f, false, webPattern, filter);
    };
    const f = configure(fixture());
    Object.assign(f.children[2]!, { deleted: true });
    child(f, "<p>Shared</p>");
    const url = "https://www.zotero.org/users/111/items/AB123456";
    const raw = "[Item](" + url + ")";
    const example = filter
      ? "[Item](" + url + ' "Duplicate")'
      : "~~~md\n" + raw + "\n~~~";
    const untouched = identityFile(example, "Shared");
    f.disk.set(named, untouched);
    f.disk.set(qualified, identityFile(raw, "Shared"));
    expect(await f.run("check")).toContain("actual.md");
    noWrites(f);
    for (const text of ["First", "Second"]) {
      const t = text === "First" ? f : configure(coldCopy(f));
      child(t, "<p>" + text + "</p>");
      await t.run("save");
      expect(t.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
      expect(t.disk.get(named)).toBe(untouched);
      expect(t.disk.get(qualified)).toBe(identityFile(raw, text));
    }
  }
});

test.each([true, false])(
  "header definitions remain evidence when only protected text uses them, group=%s",
  async (group) => {
    const setup = (f: Setup) => useWebPattern(f, group, webPattern);
    const f = setup(fixture(group));
    Object.assign(f.children[2]!, { deleted: true });
    child(f, "<p><br></p>");
    const foreign =
      "https&#58;//www.zotero.org/" +
      (group ? "users/111" : "groups/222") +
      "/items/ZX987654";
    const own =
      "https&#58;//www.zotero.org/" +
      (group ? "groups/222" : "users/111") +
      "/items/AB123456";
    const protect = (header: string, content: string) =>
      identityFile(header, "").replace(
        "%% end omega %%",
        "\n" + content + "\n%% end omega %%",
      );
    f.disk.set(
      named,
      protect(
        "---\ncitekey: paper\n---\n[src]: " + foreign,
        "[Zotero item][src]",
      ),
    );
    f.disk.set(qualified, "Unrelated");
    const before = new Map(f.disk);
    for (const action of ["open", "check"] as const)
      await expect(f.run(action)).rejects.toThrow();
    child(f, "<p>First</p>");
    await expect(f.run("save")).rejects.toThrow();
    const cold = setup(coldCopy(f, group));
    child(cold, "<p>Second</p>");
    await expect(cold.run("save")).rejects.toThrow();
    await expect(cold.run("refresh")).rejects.toThrow();
    for (const t of [f, cold]) {
      noWrites(t);
      expect(t.disk).toEqual(before);
      expect(t.z.launchURL).not.toHaveBeenCalled();
    }
    const lower = setup(fixture(group));
    lower.disk.set(qualified, protect("Reference", "[src]: " + own));
    await expect(lower.run("open")).rejects.toThrow();
    await expect(lower.run("check")).rejects.toThrow();
    noWrites(lower);
  },
);

const linkedKeyPattern =
  "Item ID: \\[([A-Z0-9]{8})\\]\\(https://www[.]zotero[.]org/(?:groups/222|users/111)/items/\\1\\)";
test.each([
  ["linked label with backreference", linkedKeyPattern],
  ["encoded select definition", ""],
  ["leading space in definition", ""],
  [
    "HTML entity in resolver",
    "https://example[.]org/open[?]source=zotero&item=([A-Z0-9]{8})",
  ],
])(
  "%s cannot redirect a fallback or escape a confirmation scan",
  async (kind, pattern) => {
    for (const group of [false, true]) {
      const setup = (f = fixture(group)) =>
        pattern ? useWebPattern(f, group, pattern) : withLibraries(f, group);
      const header = (own: boolean) => {
        const id = own ? "AB123456" : "ZX987654";
        const personal = group !== own;
        const select =
          "zotero://select/" +
          (personal ? "library" : "groups/222") +
          "/items/" +
          id;
        if (kind === "encoded select definition")
          return "[src]: " + select.replace("select", "%73elect");
        if (kind === "leading space in definition")
          return "[src]: < " + select + ">";
        if (kind === "HTML entity in resolver")
          return (
            '<a href="https://example.org/open?source=zotero&amp;item=' +
            id +
            '">Source</a>'
          );
        const url =
          "https://www.zotero.org/" +
          (personal ? "users/111" : "groups/222") +
          "/items/" +
          id;
        return "Item ID: [" + id + "](" + url + ")";
      };
      const fallback = "---\ncitekey: paper\n---\n";
      for (const text of ["", "Shared"]) {
        for (const competing of [false, true]) {
          const f = setup();
          Object.assign(f.children[2]!, { deleted: true });
          child(f, text ? "<p>Shared</p>" : "<p><br></p>");
          f.disk.set(
            named,
            identityFile(
              fallback + (competing ? "Source" : header(false)),
              text,
            ),
          );
          f.disk.set(
            qualified,
            identityFile(competing ? header(true) : "Unrelated", text),
          );
          const original = new Map(f.disk);
          for (const a of ["open", "check"] as const)
            await expect(f.run(a)).rejects.toThrow();
          expect(f.z.launchURL).not.toHaveBeenCalled();
          const refresh = setup(coldCopy(f, group));
          child(refresh, "<p>Refresh</p>");
          await expect(refresh.run("refresh")).rejects.toThrow();
          child(f, "<p>First π</p>");
          await expect(f.run("save")).rejects.toThrow();
          const cold = setup(coldCopy(f, group));
          child(cold, "<p>Second π</p>");
          await expect(cold.run("save")).rejects.toThrow();
          for (const t of [f, cold, refresh]) {
            noWrites(t);
            expect(t.disk).toEqual(original);
          }
        }
      }
      for (const action of ["create", "refresh"] as const) {
        const f = setup();
        child(f, "<p>Changed</p>");
        if (action === "refresh")
          f.disk.set(named, identityFile(fallback + "Source", "Shared"));
        const before = new Map(f.disk),
          duplicate = identityFile(header(true), "Shared");
        f.z.Prompt.confirm.mockImplementationOnce(() => {
          f.disk.set(qualified, duplicate);
          return 0;
        });
        await expect(f.run(action)).rejects.toThrow();
        expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
        noWrites(f);
        before.set(qualified, duplicate);
        expect(f.disk).toEqual(before);
      }
    }
  },
);

test.each([
  "tags",
  "content",
  "owner",
  "deleted",
  "filter",
  "duplicate",
  "identical",
])("final validation rechecks %s with the current adapter", async (mode) => {
  for (const group of [false, true]) {
    const f = useWebPattern(fixture(group), group, webPattern, "^@?(.+)[.]md$");
    const templateSource = f.disk
      .get(layout)!
      .replace(
        "{{n.note}}",
        '{% if not (n.tags | filterby("tag","equals","omit") | length) %}{{n.note}}{% endif %}',
      );
    f.disk.set(layout, templateSource);
    Object.assign(f.children[2]!, { deleted: true });
    child(f, "<p>Initial</p>");
    const old = identityFile("---\ncitekey: paper\n---\nSource", "Initial");
    f.disk.set(named, old);
    expect(await f.run("check")).toContain("Verified");
    noWrites(f);
    child(f, "<p>Revised</p>");
    const write = f.io.writeUTF8.getMockImplementation()!;
    let staged = false;
    f.io.writeUTF8.mockImplementation(async (p, s) => {
      await write(p, s);
      if (!p.includes(".zon-tmp-")) return;
      staged = true;
      const replacement = { ...(f.children[1] as object) };
      if (mode === "tags")
        Object.assign(replacement, { getTags: () => [{ tag: "omit" }] });
      if (mode === "content")
        Object.assign(replacement, { getNote: () => "<p>Later</p>" });
      if (mode === "owner") Object.assign(replacement, { parentID: 200 });
      if (mode === "deleted") Object.assign(replacement, { deleted: true });
      if (mode === "duplicate")
        Object.assign(f.children[200]!, {
          getField: (k: string) => (k === "citationKey" ? "paper" : ""),
        });
      if (mode === "filter") {
        const get = f.z.Prefs.get;
        f.z.Prefs.get = (k) =>
          k === "mdbc.filepattern" ? "^other[.]md$" : get(k);
      }
      f.children[1] = replacement;
    });
    if (mode === "identical") {
      expect(await f.run("save")).toContain("Exported");
      expect(f.io.move.mock.calls.map((row) => row[1])).toEqual([named]);
      expect(f.disk.get(named)).toBe(old.replace("Initial", "Revised"));
    } else {
      await expect(f.run("save")).rejects.toThrow();
      expect(f.io.move).not.toHaveBeenCalled();
      expect(f.disk.get(named)).toBe(old);
      expect(
        [...f.disk.keys()].some(
          (p) => p.startsWith("/profile/") && p.endsWith(".json"),
        ),
      ).toBe(false);
    }
    expect(staged).toBe(true);
    expect([...f.disk.keys()].some((p) => p.includes(".zon-tmp-"))).toBe(false);
    expect(
      [...f.disk].find(
        ([p]) => p.startsWith("/profile/") && p.endsWith(".md"),
      )?.[1],
    ).toBe(old);
  }
});
test.each(["create", "refresh"] as const)(
  "a replaced child at %s confirmation stops before staging",
  async (action) => {
    const f = fixture();
    child(f, "<p>Initial</p>");
    if (action === "refresh") {
      await f.run("create");
      f.fields.title = "New title";
      resetWrites(f);
    }
    const before = new Map(f.disk);
    f.z.Prompt.confirm.mockImplementationOnce(() => {
      f.children[1] = {
        ...(f.children[1] as object),
        getTags: () => [{ tag: "omit" }],
      };
      return 0;
    });
    await expect(f.run(action)).rejects.toThrow();
    noWrites(f);
    expect(f.disk).toEqual(before);
  },
);

test.each(["", "\n", "\r\n", "\t", "&#9;"])(
  "HTML URL whitespace %j preserves escaped conflict evidence without selecting a file",
  async (separator) => {
    const pattern =
      "^https://example[.]org/open[?]source=zotero%20desktop&item=([A-Z0-9]{8})$";
    const prefix = "---\ncitekey: paper\n---\n";
    const anchor = (key: string) =>
      '<a href="https://example.org/open?source=zotero%20desktop&amp;' +
      separator +
      "item=" +
      key +
      '">Source</a>';
    for (const group of [false, true]) {
      const setup = (f = fixture(group)) => useWebPattern(f, group, pattern);
      for (const competing of [true, false]) {
        const f = setup();
        child(f, "<p>Shared</p>");
        Object.assign(f.children[2]!, { deleted: true });
        f.disk.set(
          named,
          identityFile(
            prefix + (competing ? "Source" : anchor("ZX987654")),
            "Shared",
          ),
        );
        if (competing)
          f.disk.set(qualified, identityFile(anchor("AB123456"), "Shared"));
        const before = new Map(f.disk);
        for (const action of ["check", "open", "refresh"] as const)
          await expect(f.run(action)).rejects.toThrow();
        child(f, "<p>Edited</p>");
        await expect(f.run("save")).rejects.toThrow();
        const cold = setup(coldCopy(f, group));
        child(cold, "<p>Later</p>");
        await expect(cold.run("save")).rejects.toThrow();
        for (const t of [f, cold]) {
          noWrites(t);
          expect(t.z.launchURL).not.toHaveBeenCalled();
          expect(t.disk).toEqual(before);
        }
      }
      for (const action of ["create", "refresh"] as const) {
        const f = setup();
        if (action === "refresh")
          f.disk.set(named, identityFile(prefix + "Source", "Shared"));
        const before = new Map(f.disk),
          sibling = identityFile(anchor("AB123456"), "Initial");
        f.z.Prompt.confirm.mockImplementationOnce(() => {
          f.disk.set(qualified, sibling);
          return 0;
        });
        await expect(f.run(action)).rejects.toThrow();
        expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
        before.set(qualified, sibling);
        noWrites(f);
        expect(f.disk).toEqual(before);
      }
      const ok = setup();
      ok.disk.set(
        named,
        identityFile(
          prefix + anchor("ZX987654").replace("item=", "other="),
          "Initial",
        ),
      );
      await ok.run("open");
      expect(ok.z.launchURL).toHaveBeenCalledOnce();
      noWrites(ok);
    }
  },
);

const accountPattern =
  "https://www[.]zotero[.]org/(?:users|groups)/[^ ]+?/items/([A-Z0-9]{8})";
function webOwner(kind: string, id: string, key = "AB123456") {
  return "https://www.zotero.org/" + kind + "/" + id + "/items/" + key;
}
function accountFixture(
  get: (() => unknown) | undefined,
  group = false,
  f = fixture(group),
  pattern = accountPattern,
) {
  useWebPattern(f, group, pattern);
  Object.assign(f.z, {
    Users: {
      userLibraryID: 111,
      getLocalUserKey: () => "111",
      getCurrentUserID: get,
    },
  });
  Object.assign(f.children[2]!, { deleted: true });
  child(f, "<p>Initial</p>");
  return f;
}
test.each([
  "inline",
  "definition",
  "shadowed",
  "html",
  "label",
  "standalone",
  "mixed",
])(
  "%s web ownership is checked before opening, verifying or writing",
  async (form) => {
    for (const current of [111, 333, undefined]) {
      const pattern =
        form === "label"
          ? "Item ID: \\[([A-Z0-9]{8})\\]\\(https://www[.]zotero[.]org/users/[0-9]+/items/\\1\\)"
          : accountPattern;
      const setup = (f?: Setup) =>
        accountFixture(
          current === undefined ? undefined : () => current,
          false,
          f,
          pattern,
        );
      const f = setup();
      const u = webOwner("users", "111");
      const src = (
        {
          inline: "[Web](" + u + ")",
          definition: "[ref]: " + u,
          shadowed: "[ref]: https://example.org\n[REF]: " + u,
          html:
            '<div><a href="' + u.replace(":", "&#58;") + '">Source</a></div>',
          label: "Item ID: [AB123456](" + u + ")",
          standalone: "[Web](" + u + ")",
          mixed: "[src]: " + u + "\n[other]: " + webOwner("users", "333"),
        } as Record<string, string>
      )[form];
      const header = (form === "standalone" ? "" : openLink + "\n\n") + src;
      f.disk.set(qualified, identityFile(header, "Initial"));
      if (form !== "standalone")
        f.disk.set(
          named,
          identityFile("---\ncitekey: paper\n---\nSource", "Initial"),
        );
      const before = new Map(f.disk);
      if (current !== 111 || form === "mixed") {
        for (const action of ["open", "check", "refresh", "create"] as const)
          await expect(f.run(action)).rejects.toThrow();
        child(f, "<p>First</p>");
        await expect(f.run("save")).rejects.toThrow();
        const cold = setup(coldCopy(f));
        child(cold, "<p>Second</p>");
        await expect(cold.run("save")).rejects.toThrow();
        for (const t of [f, cold]) {
          noWrites(t);
          expect(t.z.launchURL).not.toHaveBeenCalled();
          expect(t.disk).toEqual(before);
        }
        continue;
      }
      expect(await f.run("check")).toContain("Verified");
      await f.run("open");
      expect(f.z.launchURL).toHaveBeenCalledWith(
        "obsidian://open?path=" + encodeURIComponent(qualified),
      );
      noWrites(f);
      for (const text of ["First", "Second"]) {
        const t = text === "First" ? f : setup(coldCopy(f));
        child(t, "<p>" + text + "</p>");
        await t.run("save");
        expect(t.io.move.mock.calls.map((row) => row[1])).toEqual([qualified]);
        expect(t.disk.get(qualified)).toBe(identityFile(header, text));
        expect(t.disk.get(named)).toBe(before.get(named));
      }
    }
  },
);

test("a numeric personal ID is canonical, exact, and never inferred from local identifiers", async () => {
  const long = "900719925474099312345678901234567890";
  for (const [account, owner, ok] of [
    [111, "111", true],
    ["111", "111", true],
    [long, long, true],
    [long, long.slice(0, -1) + "1", false],
    [Number(long), long, false],
    [Number.MAX_SAFE_INTEGER + 1, "9007199254740992", false],
    [undefined, "111", false],
    [null, "111", false],
    [true, "1", false],
    [{}, "111", false],
    [-1, "1", false],
    [0, "0", false],
    ["0", "0", false],
    [1.5, "1", false],
    [" 111", "111", false],
    ["0111", "111", false],
    [111, "0111", false],
    [111, "+111", false],
    [111, "1.11e2", false],
    [111, "local/111", false],
    [111, "111.0", false],
    ["throw", "111", false],
  ] as const) {
    const f = accountFixture(() => {
      if (account === "throw") throw Error("offline");
      return account;
    });
    f.disk.set(
      qualified,
      identityFile(
        openLink + "\n\n[Source](" + webOwner("users", owner) + ")",
        "Initial",
      ),
    );
    if (ok) expect(await f.run("check")).toContain("Verified");
    else await expect(f.run("check")).rejects.toThrow();
    noWrites(f);
  }
});
test("owner kind distinguishes same-key personal and group items", async () => {
  for (const group of [true, false])
    for (const [kind, id] of [
      ["groups", "222"],
      ["groups", "333"],
      ["users", "222"],
    ]) {
      const f = accountFixture(() => 222, group);
      const direct = group
        ? openLink.replace("library", "groups/222")
        : openLink;
      f.disk.set(
        qualified,
        identityFile(
          direct + "\n\n[Web](" + webOwner(kind, id) + ")",
          "Initial",
        ),
      );
      const valid = group
        ? kind === "groups" && id === "222"
        : kind === "users";
      if (valid) expect(await f.run("check")).toContain("Verified");
      else await expect(f.run("check")).rejects.toThrow();
      noWrites(f);
    }
});

test("local links and ordinary identifiers require no current account", async () => {
  const get = vi.fn(() => {
    throw Error("unavailable");
  });
  for (const header of [
    openLink,
    openLink + "\n\n~~~\n[Web](" + webOwner("users", "333") + ")\n~~~",
    "identifier: AB123456",
  ]) {
    const f = accountFixture(
      get,
      false,
      fixture(),
      "identifier: ([A-Z0-9]{8})",
    );
    f.disk.set(qualified, identityFile(header, "Initial"));
    await f.run("check");
    child(f, "<p>Fresh</p>");
    await f.run("save");
    expect(f.disk.get(qualified)).toBe(identityFile(header, "Fresh"));
  }
  expect(get).not.toHaveBeenCalled();
});

test("account change at confirmation, staging or cold Save cannot reuse a prior match", async () => {
  for (const mode of ["prompt", "stage", "cold"]) {
    let account = 111;
    const f = accountFixture(() => account);
    const initial = identityFile(
      openLink + "\n\n[src]: " + webOwner("users", "111"),
      "Initial",
    );
    f.disk.set(qualified, initial);
    await f.run("check");
    child(f, "<p>First</p>");
    if (mode === "prompt") {
      f.z.Prompt.confirm.mockImplementationOnce(() => {
        account = 333;
        return 0;
      });
      await expect(f.run("refresh")).rejects.toThrow();
      noWrites(f);
    } else if (mode === "stage") {
      const write = f.io.writeUTF8.getMockImplementation()!;
      f.io.writeUTF8.mockImplementation(async (p, s) => {
        await write(p, s);
        if (p.includes(".zon-tmp-")) account = 333;
      });
      await expect(f.run("save")).rejects.toThrow();
      expect(f.disk.get(qualified)).toBe(initial);
      expect(f.io.move).not.toHaveBeenCalled();
      expect(
        [...f.disk.keys()].some(
          (k) =>
            k.includes(".zon-tmp-") ||
            (k.startsWith("/profile/") && k.endsWith(".json")),
        ),
      ).toBe(false);
    } else {
      await f.run("save");
      for (const switchedHeader of [false, true]) {
        const g = accountFixture(() => 333, false, coldCopy(f));
        if (switchedHeader)
          g.disk.set(
            qualified,
            g.disk.get(qualified)!.replace("users/111", "users/333"),
          );
        const before = new Map(g.disk);
        child(g, "<p>Cold</p>");
        await expect(g.run("save")).rejects.toThrow();
        noWrites(g);
        expect(g.disk).toEqual(before);
      }
    }
  }
});

test.each(["create", "refresh"] as const)(
  "a same-key web arrival during %s cannot duplicate the selected item",
  async (action) => {
    for (const id of ["111", "333"])
      for (const phase of ["prompt", "stage"]) {
        const f = accountFixture(() => 111);
        if (action === "refresh")
          f.disk.set(named, identityFile(openLink, "Previous"));
        const before = new Map(f.disk),
          sibling = identityFile("[src]: " + webOwner("users", id), "Initial");
        const insert = () => {
          before.set(qualified, sibling);
          f.disk.set(qualified, sibling);
        };
        if (phase === "prompt")
          f.z.Prompt.confirm.mockImplementationOnce(() => {
            insert();
            return 0;
          });
        else {
          const write = f.io.writeUTF8.getMockImplementation()!;
          f.io.writeUTF8.mockImplementation(async (p, s) => {
            await write(p, s);
            if (p.includes(".zon-tmp-")) insert();
          });
        }
        await expect(f.run(action)).rejects.toThrow();
        expect(f.z.Prompt.confirm).toHaveBeenCalledOnce();
        expect(f.io.move).not.toHaveBeenCalled();
        if (phase === "prompt") noWrites(f);
        expect(f.disk.get(qualified)).toBe(sibling);
        expect(
          [...f.disk].filter(([key]) => key.startsWith("/v/")).sort(),
        ).toEqual([...before].filter(([key]) => key.startsWith("/v/")).sort());
      }
  },
);
test("a generated web identity must be proved and remain current through Create", async () => {
  for (const when of ["initial", "confirmation", "stage"]) {
    let active = when === "initial" ? "333" : "111";
    const f = accountFixture(() => active);
    f.fields.url = webOwner("users", "111");
    f.disk.set(layout, "[Web]({{url}})\n\n" + f.disk.get(layout));
    const before = new Map(f.disk);
    if (when === "confirmation")
      f.z.Prompt.confirm.mockImplementationOnce(() => {
        active = "333";
        return 0;
      });
    if (when === "stage") {
      const write = f.io.writeUTF8.getMockImplementation()!;
      f.io.writeUTF8.mockImplementation(async (p, s) => {
        await write(p, s);
        if (p.includes(".zon-tmp-")) active = "333";
      });
    }
    await expect(f.run("create")).rejects.toThrow();
    expect(f.io.move).not.toHaveBeenCalled();
    expect(f.disk).toEqual(before);
    expect(f.z.Prompt.confirm).toHaveBeenCalledTimes(
      when === "initial" ? 0 : 1,
    );
    if (when !== "stage") noWrites(f);
  }
});
test("numeric evidence remains scoped even for equivalent keys in mixed libraries", async () => {
  for (const [scope, source] of [
    [
      "unknown",
      webOwner("users", "111").replace("www.zotero.org", "example.org"),
    ],
    ["group", webOwner("groups", "111")],
    ["other user", webOwner("users", "333")],
    [
      "mixed",
      webOwner("users", "111") + ")\n\n[other](" + webOwner("groups", "111"),
    ],
    ["different key", webOwner("users", "111", "AB123457")],
    ["partial key", webOwner("users", "111") + ".extra"],
    ["relative authority", webOwner("users", "333").replace("https:", "")],
  ]) {
    const f = accountFixture(
      () => 111,
      false,
      fixture(),
      "/items/([A-Z0-9]{8})",
    );
    f.disk.set(
      qualified,
      identityFile(openLink + "\n\n[Web](" + source + ")", "Initial"),
    );
    await expect(f.run("open"), scope).rejects.toThrow();
    noWrites(f);
  }
});

test("bare group URLs after a qualified callout retain both the group ID and library type", async () => {
  const large = "9007199254740993123456789";
  for (const [group, owner, active, allowed] of [
    [false, "222", "111", false],
    [false, "222", "222", false],
    [false, "333", "222", false],
    ["222", "333", "222", false],
    ["222", "222", undefined, true],
    [large, large, undefined, true],
    [large, large.slice(0, -1) + "8", undefined, false],
  ] as const) {
    const f = accountFixture(() => active, !!group);
    if (group)
      Object.assign(f.z.Libraries, {
        get: () => ({ libraryType: "group", groupID: group }),
      });
    const direct = group
      ? openLink.replace("library", "groups/" + group)
      : openLink;
    f.disk.set(
      qualified,
      identityFile(quotedHeader(direct) + webOwner("groups", owner), "Initial"),
    );
    if (allowed) expect(await f.run("check")).toContain("Verified");
    else await expect(f.run("check")).rejects.toThrow();
    noWrites(f);
  }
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
