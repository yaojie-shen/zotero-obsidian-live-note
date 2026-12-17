import { test, expect } from "vitest";
import { settings, citation, obsidianURI } from "../src/core/locator";
test("URI modes", () => {
  const cfg = settings((k) => (k === "mdbc.sourcedir" ? "/v" : undefined));
  expect(obsidianURI(cfg, "/v/x y.md")).toBe(
    "obsidian://open?path=%2Fv%2Fx%20y.md",
  );
  expect(obsidianURI({ ...cfg, file: true }, "/v/a/x.md")).toBe(
    "obsidian://open?vault=v&file=a%2Fx.md",
  );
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
