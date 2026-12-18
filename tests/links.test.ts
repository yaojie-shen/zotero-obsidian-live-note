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
const topic = entry("Samples/Sample Topic");
const rows = [topic, entry("@paper"), entry("a/X"), entry("b/X")];

test.each([
  ["Sample Topic", "Demo", "[[Sample Topic|Demo]]"],
  ["./Sample%20Topic.md", "Demo", "[[Sample Topic|Demo]]"],
  [
    "obsidian://open?vault=vault&file=Sample%20Topic",
    "Sample Topic",
    "[[Sample Topic]]",
  ],
  [
    "obsidian://open?path=%2Fvault%2FSamples%2FSample%20Topic.md",
    "Demo",
    "[[Samples/Sample Topic|Demo]]",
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
  "Demo",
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
  const raw = "裸 Demo [[Sample Topic|Demo]] and [[@paper]] ![[img]] \\[[raw]]";
  const links = literals(raw);
  expect(links.map(wikiText)).toEqual(["[[Sample Topic|Demo]]", "[[@paper]]"]);
  for (const link of links)
    expect(raw.slice(link.start, link.start + link.raw.length)).toBe(link.raw);
  expect(resolveNote(rows, "X")).toBeUndefined();
  expect(resolveNote(rows, "Sample Topic")).toBe(topic);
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
