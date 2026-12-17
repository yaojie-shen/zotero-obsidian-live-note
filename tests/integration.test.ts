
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
      get: (name: string) => (name === "mdbc.sourcedir" ? "/v" : undefined),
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
  disk.set("/v/" + configFile, JSON.stringify({exportFormats: [format]}));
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
    remove: async (p: string) => {
      disk.delete(p);
    },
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
    .replace(
      "%% begin omega %%",
      "%% begin omega %%private\r\n$1",
    );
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
