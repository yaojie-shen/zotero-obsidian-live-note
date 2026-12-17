// Exercise the packaged host against an in-memory Zotero and filesystem.
import fs from "node:fs";
import { strict as assert } from "node:assert";
export async function hostTest(browser) {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e);
  });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><div id="body"></div>',
      });
    return route.fulfill({ path: "dist/package/chrome/content" + path });
  });
  await page.goto("http://localhost/");
  await page.addScriptTag({
    path: "dist/package/chrome/content/scripts/template.js",
  });
  await page.evaluate(
    ({ config, source }) => {
      window.renderTemplate = Template.render;
      window.child = "Initial child";
      window.modified = "2021-10-16 01:00:00";
      window.disk = {
        "/v/.obsidian/plugins/obsidian-zotero-desktop-connector/data.json":
          config,
        "/v/sample/layout.md": source,
        "/v/@one.md": "# One\n\n- [ ] todo\n\n%% invisible %%\n\nlast",
        "/v/@two.md": "# Two\n",
      };
      window.writes = [];
      window.scans = 0;
      window.root = "/v";
      window.Zotero_Tabs = {
        select: (id) => (window.selectedTab = id),
        add: ({ onClose, data }) => {
          if (!data?.itemID) throw Error("Missing tab data");
          const container = document.createElement("section");
          document.body.append(container);
          window.closeTab = () => {
            onClose();
            container.remove();
          };
          return { container, id: "tab" };
        },
        close: () => closeTab(),
      };
      window.IOUtils = {
        exists: async (p) => p in disk,
        makeDirectory: async () => {},
        move: async (from, to, opts) => {
          if (!opts.noOverwrite || to in disk) throw Error("collision");
          disk[to] = disk[from];
          delete disk[from];
        },
        remove: async (path) => {
          delete disk[path];
        },
        getChildren: async () => {
          window.scans++;
          return Object.keys(disk);
        },
        stat: async () => ({ type: "regular", lastModified: 1 }),
        readUTF8: async (p) => disk[p],
        writeUTF8: async (p, text, opts) => {
          writes.push([p, opts.tmpPath]);
          disk[p] = text;
        },
      };
      window.messages = [];
      window.Zotero = {
        debug: (message) => messages.push(message),
        launchURL: (url) => {
          window.launched = url;
        },
        File: {
          pathToFile: (path) => ({
            exists: () => path in disk,
            isSymlink: () => false,
          }),
        },
        Libraries: { get: () => ({ libraryType: "user" }) },
        Items: {
          getAsync: async (ids) =>
            ids.map((id) => ({
              id,
              key: "N" + id,
              dateModified: modified,
              getTags: () => (id === 2 ? [{ tag: "sample" }] : []),
              getNote: () =>
                id === 2
                  ? "<p>Second entry</p>"
                  : "<h3>" + child + "</h3><p><strong>Bold</strong></p>",
            })),
        },
        Prefs: {
          get: (k) => (k === "mdbc.sourcedir" ? window.root : undefined),
        },
        logError: (e) => {
          throw e;
        },
        ItemPaneManager: {
          registerSection: (s) => {
            window.section = s;
            return "registered";
          },
          unregisterSection: (s) => {
            window.unregistered = s;
          },
        },
      };
      window.selectItem = (id) => {
        let loaded = false;
        const parentItem = {
          id,
          key: id,
          isRegularItem: () => true,
          loadAllData: async () => {
            await Promise.resolve();
            loaded = true;
          },
          getField: (key) => {
            if (!loaded)
              throw Error("Item data missing before citation lookup");
            return key === "citationKey"
              ? id === "another"
                ? ""
                : id
              : key === "title"
                ? "Paper title"
                : key === "abstractNote"
                  ? "Abstract text"
                  : "";
          },
          getTags: () => [],
          getNotes: () => (id === "demo" ? [1, 2] : []),
          getAttachments: () => [],
          getCreatorsJSON: () => [],
          relatedItems: [],
          itemType: "preprint",
          libraryID: 1,
        };
        const args = {
          item: { isAttachment: () => true, parentItem },
          body: document.querySelector("#body"),
          setEnabled: (b) => {
            if (!b) throw Error("Disabled");
          },
        };
        section.onItemChange(args);
        section.onRender(args);
        section.onAsyncRender(args);
      };
    },
    {
      config: fs.readFileSync(
        process.env.VAULT +
          "/.obsidian/plugins/obsidian-zotero-desktop-connector/data.json",
        "utf8",
      ),
      source: fs.readFileSync(
        process.env.VAULT + "/sample/layout.md",
        "utf8",
      ),
    },
  );
  await page.addScriptTag({
    content: fs
      .readFileSync("dist/package/chrome/content/scripts/host.js", "utf8")
      .replace("chrome://obsidianlivenote/content/", "http://localhost/"),
  });
  await page.evaluate(() => {
    LiveHost.start();
    selectItem("one");
  });
  const frame = page.frameLocator("#body iframe");
  await frame.locator("h1").waitFor();
  assert.deepEqual(await page.evaluate(() => window.messages), [
    "[ObsidianLiveNote] section registered: registered",
    "[ObsidianLiveNote] pane mounted",
    "[ObsidianLiveNote] vault indexed: 4 files, 2 citation keys, 0 item keys",
    "[ObsidianLiveNote] note loaded for item one (1 matches)",
  ]);
  await page.evaluate(() => {
    window.original = document.querySelector("iframe");
    window.ui = original.contentWindow.editor;
  });
  await page.evaluate(() => ui.focus(ui.text().indexOf("%%") - 1));
  await page.keyboard.press("ArrowDown");
  assert(
    await frame
      .locator(".muted")
      .innerText()
      .then((t) => t.includes("invisible")),
  );
  await page.keyboard.press("ArrowUp");
  await frame.locator(".muted").waitFor({ state: "detached" });
  await frame.locator("input").click();
  await page.waitForFunction(() => disk["/v/@one.md"].includes("[x]"));
  assert(
    await page.evaluate(
      () => writes.length === 1 && writes[0][1].includes(".zon-tmp-"),
    ),
  );
  await page.evaluate(() => ui.focus(ui.text().length));
  await page.keyboard.insertText(" changed");
  await page.evaluate(() => selectItem("two"));
  await page.waitForFunction(() => ui.text().startsWith("# Two"));
  assert(
    await page.evaluate(
      () =>
        original === document.querySelector("iframe") &&
        disk["/v/@one.md"].endsWith(" changed"),
    ),
  );
  await page.evaluate(() => {
    disk["/v/@two.md"] = "external\n";
    window.dispatchEvent(new Event("focus"));
  });
  await page.waitForFunction(() => ui.text() === "external\n");
  await page.evaluate(() => ui.focus(ui.text().length));
  await page.keyboard.insertText("mine");
  await page.evaluate(() => (disk["/v/@two.md"] = "conflict"));
  await frame.locator("aside").waitFor();
  assert(await page.evaluate(() => disk["/v/@two.md"] === "conflict"));
  await frame.locator("#overwrite").click();
  await page.waitForFunction(() => disk["/v/@two.md"] === "external\nmine");
  await frame.locator("#tab").click();
  await page
    .frameLocator("section iframe")
    .locator(".preview")
    .first()
    .waitFor();
  assert(
    await page.evaluate(
      () =>
        document.querySelector("section iframe").contentWindow.editor.text() ===
        "external\nmine",
    ),
  );
  assert.equal(await page.locator("section iframe").getAttribute("flex"), "1");
  await frame.locator("#tab").click();
  await page.waitForFunction(() => window.selectedTab === "tab");
  assert.equal(await page.locator("section iframe").count(), 1);
  await page.evaluate(() => closeTab());
  await page.evaluate(() => selectItem("new"));
  await page.waitForFunction(() => !ui.text());
  await frame.locator("#empty").waitFor();
  assert.equal(await frame.locator("#cite").textContent(), "new");
  assert.equal(await frame.locator("#vault").textContent(), "/v");
  assert(await frame.locator("select").isDisabled());
  assert.equal(
    await frame.locator("select option:checked").textContent(),
    "No linked note",
  );
  assert(await frame.locator("select option:checked").isDisabled());
  await page.locator("#body iframe").screenshot({ path: ".tmp/empty.png" });
  await page.evaluate(() => (disk["/v/@new.md"] = "newly imported"));
  await page.waitForFunction(() => ui.text() === "newly imported");
  assert.equal(
    await frame.locator("select option:checked").textContent(),
    "@new.md",
  );
  assert(await frame.locator("select").isEnabled());
  await page.evaluate(() => selectItem("another"));
  await frame.locator("#empty").waitFor();
  assert.equal(await frame.locator("#cite").textContent(), "(no citation key)");
  await page.waitForTimeout(1100);
  assert.equal(await page.evaluate(() => window.scans), 2);
  assert(await frame.locator("#create").isDisabled());
  await page.evaluate(() => (window.root = ""));
  await frame.locator("#rescan").click();
  await frame
    .locator("#vault")
    .filter({ hasText: "Set the vault folder" })
    .waitFor();
  await page.evaluate(() => {
    window.root = "/v";
    disk["/v/@manual.md"] = "manual";
  });
  await frame.locator("#rescan").click();
  await page.waitForFunction(() => window.scans === 3);
  await page.evaluate(() => selectItem("manual"));
  await page.waitForFunction(() => ui.text() === "manual");
  await frame.locator("#refresh").click();
  await frame.locator("#notice").filter({ hasText: "Sync stopped" }).waitFor();
  assert.equal(await page.evaluate(() => disk["/v/@manual.md"]), "manual");
  await page.evaluate(() => selectItem("demo"));
  await frame
    .locator("#children")
    .filter({ hasText: "2 available to the template" })
    .waitFor();
  const target = "/v/sample/out/@demo.md";
  assert.equal(await page.evaluate((p) => disk[p], target), undefined);
  await frame.locator("#create").click();
  await page.waitForFunction(() => ui.text().includes("Initial child"));
  assert(!(await page.evaluate(() => ui.text().includes("Second entry"))));
  assert(await page.evaluate(() => ui.text().includes("**Bold**")));
  await page.keyboard.insertText("my protected text");
  await page.waitForFunction(() =>
    ui
      .text()
      .includes(
        "%% begin omega %%\nmy protected text\n%% end omega %%",
      ),
  );
  const before = await page.evaluate(() => ui.text());
  await page.evaluate(() => {
    window.modified = "2099-01-01 00:00:00";
    window.child = "Latest child";
    window.dispatchEvent(new Event("focus"));
  });
  await frame.locator("#refresh.updated").waitFor();
  await frame.locator("#refresh").click();
  await page.waitForFunction((p) => disk[p]?.includes("Latest child"), target);
  assert(
    await page.evaluate(
      () =>
        ui.text().includes("my protected text") &&
        !ui.text().includes("Initial child"),
    ),
  );
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+z" : "Control+z",
  );
  await page.waitForFunction(
    ({ target, before }) => disk[target] === before && ui.text() === before,
    { target, before },
  );
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z",
  );
  await page.waitForFunction(() => ui.text().includes("Latest child"));
  await page.evaluate(() => selectItem("manual"));
  await page.waitForFunction(() => ui.text() === "manual");
  await page.evaluate(() => selectItem("demo"));
  await page.waitForFunction(() => ui.text().includes("my protected text"));
  await page.evaluate((p) => {
    disk[p] = "%% begin omega %%%% end omega %%";
    window.dispatchEvent(new Event("focus"));
  }, target);
  await frame.locator(".writing").click();
  await page.keyboard.insertText("inside");
  await page.waitForFunction(
    () =>
      ui.text() ===
      "%% begin omega %%\ninside\n%% end omega %%",
  );
  await page.evaluate((p) => {
    disk[p] = "external conflict";
  }, target);
  await frame.locator("#refresh").click();
  await frame.locator("aside").waitFor();
  assert.equal(
    await page.evaluate((p) => disk[p], target),
    "external conflict",
  );
  await frame.locator("#reload").click();
  await page.waitForFunction(() => ui.text() === "external conflict");
  console.log(
    "Markdown export: no auto-create, missing key, handwritten guard, create, initial cursor, child import, badge, sync, undo/redo, index, adjacent markers and conflict OK",
  );
  await page.evaluate(() =>
    ui.load(["/v/@new.md"], "/v/@new.md", "before $x$ after\n\nnext"),
  );
  const inline = frame.locator(".katex");
  await inline.click();
  await frame.locator(".cm-line").filter({ hasText: "$x$" }).waitFor();
  await page.evaluate(() => ui.focus(1));
  await inline.waitFor();
  await frame.locator("#mode").click();
  assert(
    await frame
      .locator(".cm-content")
      .innerText()
      .then((t) => t.includes("$x$")),
  );
  await frame.locator("#mode").click();
  await page.evaluate(() =>
    ui.load(
      ["scratch.md"],
      "scratch.md",
      "# Heading\n\n- item\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n[Example](https://example.org)",
    ),
  );
  await frame.locator("h1").click();
  await frame.locator(".cm-line").filter({ hasText: "# Heading" }).waitFor();
  await frame.locator(".table .edit").click();
  await frame.locator(".cm-content").filter({ hasText: "| A | B |" }).waitFor();
  assert.equal(
    await frame.locator("a").getAttribute("href"),
    "https://example.org",
  );
  await page.evaluate(() => ui.focus(ui.text().indexOf("- item") + 6));
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("next");
  assert(await page.evaluate(() => ui.text().includes("- item\n- next")));
  console.log(
    "Live Preview: heading, table, link and Markdown list continuation OK",
  );
  await page.evaluate(() =>
    ui.load(
      ["callouts.md"],
      "callouts.md",
      "> [!tip] Read [[DemoTopic]]\n> - [ ] check this\n\nafter",
    ),
  );
  const callout = frame.locator(".preview.callout");
  assert.equal(await callout.locator("summary,details").count(), 0);
  await callout.locator(".callout-title a").click();
  assert.match(
    await page.evaluate(() => window.launched),
    /obsidian:.*file=DemoTopic/,
  );
  await callout.locator("input").click();
  assert(await page.evaluate(() => ui.text().includes("- [x] check this")));
  await callout.locator(".edit").click();
  await frame.locator(".cm-line").filter({ hasText: "[!tip]" }).waitFor();
  await page.evaluate(() => ui.focus(ui.text().length));
  await callout.locator(".callout-title").click({ position: { x: 5, y: 8 } });
  await frame.locator(".cm-line").filter({ hasText: "[!tip]" }).waitFor();
  console.log(
    "Toolbar placeholder and static callout links, checkbox, Edit and click-to-edit OK",
  );
  await page.evaluate(() => LiveHost.shutdown());
  assert(
    await page.evaluate(
      () => unregistered === "registered" && !document.querySelector("iframe"),
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Host: PDF parent, iframe reuse, keyboard, checkbox, debounce, switch flush, hot reload, conflict, overwrite, tab dedup, XUL flex, empty state, cooldown, manual rescan, shutdown OK",
  );
  await page.close();
}
