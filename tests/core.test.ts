import { test, expect, vi } from "vitest";
import { Vault, settings, citation } from "../src/core/locator";
import { Note } from "../src/core/save";
const files: Record<string, string> = {
  "/v/@Alpha one.md": "---\ncitekey: Beta\n---\n/items/AB12) /items/EF34)",
  "/v/a/@Alpha two.MD": "---\ncitekey: Alpha\n---\n/items/AB12)",
  "/v/.hidden/@Alpha.md": "",
  "/v/a/Fig A.png": "",
  "/v/b/Fig A.png": "",
  "/v/a/.secret": "",
  "/v/@Alpha.md.zon-tmp-2": "",
};
async function scan(prefs: Record<string, any> = {}) {
  const p: Record<string, any> = {
    "mdbc.sourcedir": "/v",
    "mdbc.filefilterstrategy": "customfileregexp",
    "mdbc.filepattern": "^@(\\S+).*\\.md$",
    ...prefs,
  };
  const v = new Vault(settings((k) => p[k]));
  await v.scan({
    async stat(p) {
      return { type: p in files ? "regular" : "directory" };
    },
    async readUTF8(p) {
      return files[p];
    },
    async getChildren(p) {
      return [
        ...new Set(
          Object.keys(files)
            .filter((f) => f.startsWith(p + "/"))
            .map((f) => p + "/" + f.slice(p.length + 1).split("/")[0]),
        ),
      ];
    },
  });
  return v;
}
test("filename capture, case, multiple results, skips hidden and temporary files", async () => {
  const v = await scan();
  expect(v.find("alpha", "")).toHaveLength(2);
  expect(v.names.size).toBe(3);
  expect(v.find("beta", "")).toHaveLength(0);
});
test("default filename and YAML fallback", async () => {
  const v = await scan({ "obsidianlive.filefilterstrategy": "default" });
  expect(v.find("alpha one", "")).toHaveLength(1);
  expect(v.find("beta", "")).toHaveLength(1);
});
test("override switches to YAML", async () =>
  expect(
    (await scan({ "obsidianlive.matchstrategy": "citekeyyaml" })).find(
      "beta",
      "",
    ),
  ).toEqual(["/v/@Alpha one.md"]));
test("all Zotero keys", async () => {
  const v = await scan({ "mdbc.matchstrategy": "zotitemkey" });
  expect(v.find("", "AB12")).toHaveLength(2);
  expect(v.find("", "EF34")).toHaveLength(1);
});
test("asset resolution prefers same directory and decodes paths", async () => {
  const v = await scan();
  expect(v.asset("Fig A.png", "/v/b/p.md")).toBe("/v/b/Fig A.png");
  expect(v.asset("a/fig%20a.png", "/v/p.md")).toBe("/v/a/Fig A.png");
  expect(v.asset("../../secret", "/v/a/p.md")).toBeUndefined();
  expect(v.names.get("fig a.png")).toHaveLength(2);
});
test("URI modes", async () => {
  expect((await scan()).uri("/v/x y.md")).toBe(
    "obsidian://open?path=%2Fv%2Fx%20y.md",
  );
  expect(
    (await scan({ "mdbc.obsidianresolvewithfile": true })).uri("/v/a/x.md"),
  ).toBe("obsidian://open?vault=v&file=a%2Fx.md");
});
test("citation sources", () => {
  expect(citation({ getField: () => "native" })).toBe("native");
  expect(
    citation({
      getField: (k: string) => (k === "extra" ? "X\nCitation Key: abc" : ""),
    }),
  ).toBe("abc");
  expect(
    citation(
      { getField: () => "" },
      { KeyManager: { get: () => ({ citationKey: "bbt" }) } },
    ),
  ).toBe("bbt");
});
async function fixture() {
  const io = {
    disk: "original",
    async readUTF8() {
      return this.disk;
    },
    async stat() {
      return { lastModified: 1 };
    },
    writeUTF8: vi.fn(
      async (_: string, s: string, _opts: { tmpPath: string }) => {
        io.disk = s;
      },
    ),
  };
  const n = new Note("/x", io);
  await n.sync();
  return { io, n };
}
test("atomic snapshot and clean reload", async () => {
  const { io, n } = await fixture();
  n.text = "edit";
  await n.sync("save");
  expect(io.writeUTF8).toHaveBeenCalledWith("/x", "edit", {
    tmpPath: expect.stringMatching(/^\/x\.zon-tmp-\d+$/),
  });
  io.disk = "third";
  await n.sync();
  expect(n.text).toBe("third");
});
test.each(["reload", "overwrite"] as const)(
  "same timestamp conflict, explicit %s",
  async (action) => {
    const { io, n } = await fixture();
    n.text = "mine";
    io.disk = "other";
    await n.sync("save");
    expect(n.conflict).toBe(true);
    expect(io.writeUTF8).not.toHaveBeenCalled();
    await n.sync(action);
    expect(n.text).toBe(action === "reload" ? "other" : "mine");
    expect(io.disk).toBe(n.text);
    expect(n.dirty).toBe(false);
  },
);
test("failed write retains edits", async () => {
  const { io, n } = await fixture();
  n.text = "new";
  io.writeUTF8.mockRejectedValueOnce(Error("full"));
  await expect(n.sync("save")).rejects.toThrow("full");
  expect(n.dirty).toBe(true);
});
test("edits during an asynchronous write remain dirty", async () => {
  const { io, n } = await fixture();
  n.text = "first";
  io.writeUTF8.mockImplementationOnce(async (_, s) => {
    io.disk = s;
    n.text = "second";
  });
  await n.sync("save");
  expect(io.disk).toBe("first");
  expect(n.dirty).toBe(true);
  await n.sync("save");
  expect(io.disk).toBe("second");
});
test.each(["", "[", "(?:)"])(
  "fallback for unsafe custom patterns %j",
  (pattern) => {
    const config = settings(
      (k) =>
        (
          ({
            "mdbc.filepattern": pattern,
            "mdbc.zotkeyregexp": pattern,
            "mdbc.yamlkeyword": "",
            "mdbc.filefilterstrategy": "customfileregexp",
          }) as Record<string, string>
        )[k],
    );
    expect(config.filter.test("@paper.md")).toBe(true);
    expect(config.filter.test("unrelated.md")).toBe(false);
    expect(config.zot.exec("/items/ABCD)")?.[1]).toBe("ABCD");
    expect(config.keyword).toBe("citekey");
  },
);
test("broken entries and inaccessible children do not interrupt indexing", async () => {
  const v = new Vault(
    settings((k) =>
      k === "mdbc.sourcedir"
        ? "/v"
        : k === "mdbc.matchstrategy"
          ? "citekeyyaml"
          : undefined,
    ),
  );
  await v.scan({
    async getChildren(dir) {
      if (dir !== "/v") throw Error("permission");
      return ["/v/0folder", "/v/1broken", "/v/@bad.md", "/v/@good.md"];
    },
    async stat(p) {
      if (p.endsWith("broken")) throw Error("symlink");
      return { type: p.endsWith("folder") ? "directory" : "regular" };
    },
    async readUTF8(p) {
      if (p.endsWith("bad.md")) throw Error("placeholder");
      return "---\ncitekey: ok\n---";
    },
  });
  expect(v.find("ok", "")).toEqual(["/v/@good.md"]);
});
test("edits preserve mixed line endings and undo restores the exact sync snapshot", async () => {
  const { n } = await fixture();
  const original =
    "heading\r\n%% begin omega %%\nhello\n%% end omega %%\r\n";
  n.text = original;
  n.edit(original.replace(/\r/g, "").replace("hello", "edited"));
  expect(n.text).toBe(original.replace("hello", "edited"));
  const next = "new\r\n" + original;
  n.refreshed(original, next);
  n.edit(original.replace(/\r/g, ""));
  expect(n.text).toBe(original);
  n.edit(next.replace(/\r/g, ""));
  expect(n.text).toBe(next);
});
