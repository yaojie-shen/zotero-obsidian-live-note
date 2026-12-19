import { test, expect } from "vitest";
import { settings } from "../src/core/locator";
import { record } from "../src/native/catalog";
import {
  literals,
  nativeLink,
  localLink,
  wikiText,
  resolveNote,
} from "../src/native/links";
import { selectedParent } from "../src/host";

const cfg = settings((k) => (k === "mdbc.sourcedir" ? "/vault" : undefined));
const entry = (name: string) => record(cfg, "/vault/" + name + ".md", "");
const orb = entry("Box B/Blue Glass Orb");
const rows = [orb, entry("@paper"), entry("a/X"), entry("b/X")];

test.each([
  ["Blue Glass Orb", "Orb", "[[Blue Glass Orb|Orb]]"],
  ["./Blue%20Glass%20Orb.md", "Orb", "[[Blue Glass Orb|Orb]]"],
  [
    "obsidian://open?vault=vault&file=Blue%20Glass%20Orb",
    "Blue Glass Orb",
    "[[Blue Glass Orb]]",
  ],
  [
    "obsidian://open?path=%2Fvault%2FBox%20B%2FBlue%20Glass%20Orb.md",
    "Orb",
    "[[Box B/Blue Glass Orb|Orb]]",
  ],
  ["a/X.md", "alias", "[[a/X|alias]]"],
  ["@paper", "@paper", "[[@paper]]"],
])("resolves %s and preserves its display name", (href, label, md) => {
  const link = nativeLink(href, label, cfg, rows);
  expect(link).toBeDefined();
  expect(wikiText(link!)).toBe(md);
});
test.each([
  "https://example.com",
  "zotero://select/library/items/1234",
  "mailto:a@test.com",
  "//host/file",
  "www.example.org",
  "site.example.com/file",
  "javascript:alert(1)",
  "#heading",
  "file:///tmp/note",
])("leaves non-note destinations alone (%s)", (href) => {
  expect(localLink(href)).toBe(false);
});
test.each([
  "X",
  "Orb",
  "../a/X",
  "obsidian://open?file=X",
  "obsidian://open?file=@paper&file=X",
  "obsidian://open?vault=Other&file=@paper",
  "obsidian://open?path=/other/@paper.md",
  "obsidian://new?file=@paper",
  "%zzz",
])("never guesses a destination for %s", (href) => {
  expect(nativeLink(href, "See", cfg, rows)).toBeUndefined();
});
test("literal decoration preserves source offsets, skips embeds, escaped markup and bare aliases", () => {
  const raw = "裸 Orb [[Blue Glass Orb|Orb]] and [[@paper]] ![[img]] \\[[raw]]";
  const links = literals(raw);
  expect(links.map(wikiText)).toEqual(["[[Blue Glass Orb|Orb]]", "[[@paper]]"]);
  for (const link of links)
    expect(raw.slice(link.start, link.start + link.raw.length)).toBe(link.raw);
  expect(resolveNote(rows, "X")).toBeUndefined();
  expect(resolveNote(rows, "Blue Glass Orb")).toBe(orb);
});
test("the library menu only accepts a single live item or one of its children", () => {
  const parent = { isRegularItem: () => true };
  const child = { isRegularItem: () => false, parentItem: parent };
  expect(selectedParent([parent])).toBe(parent);
  expect(selectedParent([child])).toBe(parent);
  for (const items of [
    [],
    [parent, child],
    [{ ...child, deleted: true }],
    [{ ...child, parentItem: null }],
    [{ ...child, parentItem: { ...parent, deleted: true } }],
  ])
    expect(selectedParent(items)).toBeUndefined();
});

test.each([0, 1, 2, 3, 4])(
  "wiki decoration honors %i backslashes before the opener",
  (count) => {
    const prefix = "Read " + "\\".repeat(count);
    expect(literals(prefix + "[[Peak]]").map((link) => link.start)).toEqual(
      count % 2 ? [] : [prefix.length],
    );
  },
);
