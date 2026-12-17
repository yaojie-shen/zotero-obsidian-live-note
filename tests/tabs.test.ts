import { expect, test } from "vitest";
import { existingTab } from "../src/host";
test("tab reuse requires the same window and full file path, including during initial load", () => {
  const win = {},
    other = {};
  const panes = [
    { win, paths: ["/v/a.md"] },
    { win: other, tab: "different-window", paths: ["/v/a.md"] },
    { win, tab: "different-file", paths: ["/v/sub/a.md"] },
    { win, tab: "match", paths: ["/v/a.md"] },
  ];
  expect(existingTab(panes, win, "/v/a.md")).toBe("match");
  expect(existingTab(panes, win, "/other/a.md")).toBeUndefined();
  expect(existingTab(panes, {}, "/v/a.md")).toBeUndefined();
});
