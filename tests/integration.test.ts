
import { expect, test, vi } from "vitest";
import { Integration, configFile } from "../src/core/integration";
import { Vault, settings } from "../src/core/locator";
import { toMarkdown } from "../src/core/markdown";
import {
  checkSync,
  finish,
  retained,
  importPattern,
} from "../src/core/persist";
import { render } from "../src/core/template";
import { context, stale, summary } from "../src/core/zotero-data";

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
    Libraries: {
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
  return context(item, z, toMarkdown);
}
function fixture() {
  const disk = new Map<string, string>([
    [
      "/v/" + template,
      '{% persist "omega" %}{% endpersist %}',
    ],
    ["/cache/library/ANN12345.png", "image"],
  ]);
  disk.set("/v/" + configFile, JSON.stringify({exportFormats: [format]}));
  const vault = new Vault(
    settings((k) => (k === "mdbc.sourcedir" ? "/v" : undefined)),
  );
  const io = {
    exists: async (p: string) => disk.has(p),
    readUTF8: async (p: string) => disk.get(p)!,
    makeDirectory: vi.fn(async () => {}),
    writeUTF8: vi.fn(async (p: string, text: string) => {
      disk.set(p, text);
    }),
    move: vi.fn(
      async (from: string, to: string, opts: { noOverwrite: true }) => {
        if (opts.noOverwrite && disk.has(to)) throw Error("exists");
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
  const integration = new Integration(vault, io, render, () => false);
  return { disk, io, vault, integration };
}
test("child HTML, metadata, stale indicator", async () => {
  const { data } = await mock();
  expect(data.notes).toHaveLength(2);
  expect(summary(data.notes)).toBe(
    "2 Zotero notes (2 available to the template)",
  );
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
  const stamp = "%% Import Date: 2026-01-01T00:00:00Z %%\n";
  expect(stale(md + data.notes[1].note + stamp, "", data.notes)).toBe(false);
  expect(stale(stamp, "", data.notes)).toBe(true);
  expect(stale(md + data.notes[1].note + stamp, "2026-01-02 00:00:00", data.notes)).toBe(true);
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
test("default paths, collision, symlink and traversal safety", async () => {
  const { disk, io, integration } = fixture();
  const path = "/v/blue/out/paper.md";
  disk.set(path, "original");
  expect((await integration.create(await mock(), "key")).created).toBe(false);
  expect(io.writeUTF8).not.toHaveBeenCalled();
  disk.delete(path);
  io.move.mockImplementationOnce(async () => {
    disk.set(path, "raced");
    throw Error("exists");
  });
  expect((await integration.create(await mock(), "key")).created).toBe(false);
  expect(disk.get(path)).toBe("raced");
  expect([...disk.keys()].some((k) => k.includes(".zon-tmp-"))).toBe(false);
  const input = await mock();
  input.data.citekey = "../other";
  await expect(integration.create(input, "key")).rejects.toThrow(
    "citation key",
  );
  disk.set(
    "/v/" + configFile,
    JSON.stringify({ exportFormats: [{ ...format, outputPathTemplate: "../escape.md" }] }),
  );
  await expect(integration.create(await mock(), "key")).rejects.toThrow(
    "Unsafe",
  );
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
test("custom configured paths, group URIs, missing PNG and symlink guards", async () => {
  const { io, disk, vault, integration } = fixture();
  disk.set(
    "/v/" + configFile,
    JSON.stringify({
      exportFormats: [
        {
          outputPathTemplate: "Notes/{{citekey}}",
          templatePath: "custom.md",
          imageOutputPathTemplate: "assets/{{citekey}}",
        },
      ],
    }),
  );
  disk.set(
    "/v/custom.md",
    '{{desktopURI}} {{annotations.length}} {% persist "omega" %}{% endpersist %}',
  );
  disk.delete("/cache/library/ANN12345.png");
  const result = await integration.create(await mock(true), "AB123456");
  expect(result.path).toBe("/v/Notes/paper.md");
  expect(disk.get(result.path)).toContain(
    "zotero://select/groups/222/items/AB123456 0",
  );
  expect(io.copy).not.toHaveBeenCalled();
  const linked = new Integration(
    vault,
    io,
    render,
    (path) => path === "/v/Notes",
  );
  await expect(linked.prepare(await mock())).rejects.toThrow("symlinks");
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
