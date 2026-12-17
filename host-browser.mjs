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
  await page.evaluate(() => {
    window.disk = {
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
    window.Zotero = {
      Prefs: { get: (k) => (k === "mdbc.sourcedir" ? window.root : undefined) },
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
      const parentItem = {
        id,
        key: id,
        isRegularItem: () => true,
        getField: () => (id === "another" ? "" : id),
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
  });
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
  await frame.locator("#empty").screenshot({ path: ".tmp/empty.png" });
  await page.evaluate(() => (disk["/v/@new.md"] = "newly imported"));
  await page.waitForFunction(() => ui.text() === "newly imported");
  await page.evaluate(() => selectItem("another"));
  await frame.locator("#empty").waitFor();
  assert.equal(await frame.locator("#cite").textContent(), "(no citation key)");
  await page.waitForTimeout(1100);
  assert.equal(await page.evaluate(() => window.scans), 2);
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
