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
        body: '<!doctype html><style>.btn{width:28px;height:28px}</style><div id="zotero-item-pane-content" style="width:400px;height:80vh"></div><item-pane-sidenav id="zotero-view-item-sidenav"><button data-pane="info">Info</button><div class="highlight-notes-active"></div></item-pane-sidenav>',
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
        "/v/@two.md": "# Two\n\n![[test.png]]",
        "/v/test.png":
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      };
      window.writes = [];
      window.scans = 0;
      window.root = "/v";
      window.Zotero_Tabs = {
        selectedID: "zotero-pane",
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
        read: async (p) =>
          Uint8Array.from(atob(disk[p]), (c) => c.charCodeAt(0)),
        writeUTF8: async (p, text, opts) => {
          writes.push([p, opts.tmpPath]);
          disk[p] = text;
        },
      };
      window.messages = [];
      window.iframeErrors = [];
      window.readyCount = 0;
      // Simulate XUL dropping load and the initial ready. A retry must connect.
      window.addEventListener(
        "load",
        (e) => {
          if (e.target instanceof HTMLIFrameElement)
            e.stopImmediatePropagation();
        },
        true,
      );
      window.addEventListener("message", (e) => {
        if (e.data?.channel !== "obsidianlivenote") return;
        if (e.data.type === "ready" && !window.readyCount++)
          e.stopImmediatePropagation();
      });
      window.Zotero = {
        Profile: { dir: "/private-profile" },
        Notifier: { registerObserver: () => 1, unregisterObserver: () => {} },
        debug: (message) => messages.push(message),
        launchURL: (url) => {
          window.launched = url;
        },
        File: {
          getResourceAsync: async (url) => (url.endsWith(".json") ? "{}" : ""),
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
          registerObserver: () => 1,
          unregisterObserver: () => {},
          get: (k) => (k === "mdbc.sourcedir" ? window.root : undefined),
        },
        logError: (e) => {
          if (String(e).includes("iframe error: synthetic"))
            return iframeErrors.push(String(e));
          throw e;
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
        const deck = document.querySelector("#zotero-item-pane-content");
        deck.selectedIndex = 1;
        document.querySelector("item-pane-sidenav").container = {
          item: { isAttachment: () => true, parentItem },
        };
        deck.textContent = id;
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
    LiveHost.start(window);
    selectItem("one");
  });
  assert.equal(await page.locator("iframe").count(), 0);
  await page.locator(".obsidian-live-nav button").click();
  const frame = page.frameLocator("#obsidian-live-page iframe");
  await frame.locator("h1").waitFor();
  const pane = page.frame({ url: /editor\.html#/ });
  await page.waitForFunction(() =>
    messages.some((m) => m.includes("note loaded:")),
  );
  assert.deepEqual(await page.evaluate(() => window.messages), [
    "[ObsidianLiveNote] pane created (sidebar)",
    "[ObsidianLiveNote] iframe ready (sidebar)",
    "[ObsidianLiveNote] vault indexed: 5 files, 2 citation keys, 0 item keys",
    "[ObsidianLiveNote] note loaded: @one.md (item=one, matches=1, chars=40)",
  ]);
  await page.evaluate(() => {
    window.original = document.querySelector("iframe");
    const token = new URL(original.src).hash.slice(1);
    if (readyCount < 2) throw Error("Handshake did not retry");
    // Wrong sender, wrong channel and duplicated ready must be harmless.
    window.postMessage(
      {
        channel: "obsidianlivenote",
        token,
        type: "error",
        message: "wrong source",
      },
      "*",
    );
    original.contentWindow.postMessage(
      { channel: "obsidianlivenote", token, type: "ping" },
      "*",
    );
  });
  await pane.evaluate(() => {
    parent.postMessage(
      {
        channel: "wrong",
        token: location.hash.slice(1),
        type: "error",
        message: "wrong channel",
      },
      "*",
    );
    window.dispatchEvent(
      new ErrorEvent("error", { message: "synthetic error" }),
    );
    window.dispatchEvent(
      new PromiseRejectionEvent("unhandledrejection", {
        promise: Promise.resolve(),
        reason: "synthetic rejection",
      }),
    );
  });
  await page.waitForFunction(
    () => iframeErrors.length === 2 && readyCount >= 3,
  );
  assert.equal(
    await page.evaluate(
      () => messages.filter((m) => m.includes("iframe ready")).length,
    ),
    1,
  );
  await pane.evaluate(() => editor.focus(editor.text().indexOf("%%") - 1));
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
  await pane.evaluate(() => editor.focus(editor.text().length));
  await page.keyboard.insertText(" changed");
  await page.evaluate(() => selectItem("two"));
  await pane.waitForFunction(() => editor.text().startsWith("# Two"));
  await frame.locator("img[data-asset]").evaluate((img) => img.decode());
  await pane.evaluate(() => {
    parent.postMessage(
      {
        channel: "obsidianlivenote",
        type: "action",
        token: location.hash.slice(1),
        name: "edit",
        value: "stale",
        docID: 1,
      },
      "*",
    );
  });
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
  await pane.waitForFunction(() => editor.text() === "external\n");
  await pane.evaluate(() => editor.focus(editor.text().length));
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
  assert.equal(
    await page
      .frameLocator("section iframe")
      .locator("main")
      .evaluate(() => editor.text()),
    "external\nmine",
  );
  assert.equal(await page.locator("section iframe").getAttribute("flex"), "1");
  await frame.locator("#tab").click();
  await page.waitForFunction(() => window.selectedTab === "tab");
  assert.equal(await page.locator("section iframe").count(), 1);
  await page.evaluate(() => closeTab());
  await page.evaluate(() => selectItem("new"));
  await pane.waitForFunction(() => !editor.text());
  await frame.locator("#empty").waitFor();
  assert.equal(await frame.locator("#cite").textContent(), "new");
  assert.equal(await frame.locator("#vault").textContent(), "/v");
  assert(await frame.locator("select").isDisabled());
  assert.equal(
    await frame.locator("select option:checked").textContent(),
    "No linked note",
  );
  assert(await frame.locator("select option:checked").isDisabled());
  await page
    .locator("#obsidian-live-page iframe")
    .screenshot({ path: ".tmp/empty.png" });
  await page.evaluate(() => (disk["/v/@new.md"] = "newly imported"));
  await pane.waitForFunction(() => editor.text() === "newly imported");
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
  await pane.waitForFunction(() => editor.text() === "manual");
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
  await pane.waitForFunction(() => editor.text().includes("Initial child"));
  assert(await pane.evaluate(() => editor.text().includes("Second entry")));
  assert(await pane.evaluate(() => editor.text().includes("**Bold**")));
  await page.keyboard.insertText("my protected text");
  await pane.waitForFunction(() =>
    editor
      .text()
      .includes(
        "%% begin omega %%\nmy protected text\n%% end omega %%",
      ),
  );
  const before = await pane.evaluate(() => editor.text());
  await page.evaluate(() => {
    window.modified = "2099-01-01 00:00:00";
    window.child = "Latest child";
    window.dispatchEvent(new Event("focus"));
  });
  await frame.locator("#refresh.updated").waitFor();
  await frame.locator("#refresh").click();
  await page.waitForFunction((p) => disk[p]?.includes("Latest child"), target);
  assert(
    await pane.evaluate(
      () =>
        editor.text().includes("my protected text") &&
        !editor.text().includes("Initial child"),
    ),
  );
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+z" : "Control+z",
  );
  await page.waitForFunction(({ target, before }) => disk[target] === before, {
    target,
    before,
  });
  assert.equal(await pane.evaluate(() => editor.text()), before);
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z",
  );
  await pane.waitForFunction(() => editor.text().includes("Latest child"));
  await page.evaluate(() => selectItem("manual"));
  await pane.waitForFunction(() => editor.text() === "manual");
  await page.evaluate(() => selectItem("demo"));
  await pane.waitForFunction(() => editor.text().includes("my protected text"));
  await page.evaluate((p) => {
    disk[p] = "%% begin omega %%%% end omega %%";
    window.dispatchEvent(new Event("focus"));
  }, target);
  await frame.locator(".writing").click();
  await page.keyboard.insertText("inside");
  await pane.waitForFunction(
    () =>
      editor.text() ===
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
  await pane.waitForFunction(() => editor.text() === "external conflict");
  console.log(
    "Markdown export: no auto-create, missing key, handwritten guard, create, initial cursor, child import, badge, sync, undo/redo, index, adjacent markers and conflict OK",
  );
  const load = async (text) => {
    await page.evaluate(
      ({ target, text }) => {
        disk[target] = text;
        window.dispatchEvent(new Event("focus"));
      },
      { target, text },
    );
    await pane.waitForFunction((expected) => editor.text() === expected, text);
    await pane.evaluate(() => editor.focus(editor.text().length));
  };
  await load("before $x$ after\n\nnext");
  const inline = frame.locator(".katex");
  await inline.click();
  await frame.locator(".cm-line").filter({ hasText: "$x$" }).waitFor();
  await pane.evaluate(() => editor.focus(1));
  await inline.waitFor();
  await frame.locator("#mode").click();
  assert(
    await frame
      .locator(".cm-content")
      .innerText()
      .then((t) => t.includes("$x$")),
  );
  await frame.locator("#mode").click();
  await load(
    "# Heading\n\n- item\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n[Example](https://example.org)",
  );
  await frame.locator("h1").click();
  await frame.locator(".cm-line").filter({ hasText: "# Heading" }).waitFor();
  await frame.locator(".table .edit").click();
  await frame.locator(".cm-content").filter({ hasText: "| A | B |" }).waitFor();
  assert.equal(
    await frame.locator("a").getAttribute("href"),
    "https://example.org",
  );
  await pane.evaluate(() => editor.focus(editor.text().indexOf("- item") + 6));
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("next");
  assert(await pane.evaluate(() => editor.text().includes("- item\n- next")));
  console.log(
    "Live Preview: heading, table, link and Markdown list continuation OK",
  );
  await page.waitForFunction((p) => disk[p].includes("- next"), target);
  await load("> [!tip] Read [[DemoTopic]]\n> - [ ] check this\n\nafter");
  const callout = frame.locator(".preview.callout");
  await callout.waitFor();
  assert.equal(await callout.locator("summary,details").count(), 0);
  await callout.locator(".callout-title a").click();
  await page.waitForFunction(() => window.launched);
  assert.match(
    await page.evaluate(() => window.launched),
    /obsidian:.*file=DemoTopic/,
  );
  await callout.locator("input").click();
  assert(await pane.evaluate(() => editor.text().includes("- [x] check this")));
  await callout.locator(".edit").click();
  await frame.locator(".cm-line").filter({ hasText: "[!tip]" }).waitFor();
  await pane.evaluate(() => editor.focus(editor.text().length));
  await callout.locator(".callout-title").click({ position: { x: 5, y: 8 } });
  await frame.locator(".cm-line").filter({ hasText: "[!tip]" }).waitFor();
  console.log(
    "Toolbar placeholder and static callout links, checkbox, Edit and click-to-edit OK",
  );
  await page.locator("[data-pane=info]").click();
  assert(await page.locator("#zotero-item-pane-content").isVisible());
  assert(await page.locator("#obsidian-live-page").isHidden());
  await page.locator(".obsidian-live-nav button").click();
  assert(
    await page.evaluate(
      () => original === document.querySelector("#obsidian-live-page iframe"),
    ),
  );
  await page.evaluate(() => LiveHost.shutdown());
  assert(
    await page.evaluate(
      () =>
        !document.querySelector(
          ".obsidian-live-nav, #obsidian-live-page, iframe",
        ),
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Host: postMessage, dropped ready/load, source and channel checks, error forwarding, image bytes, PDF parent, iframe reuse, keyboard, checkbox, debounce, switch flush, hot reload, conflict, overwrite, tab dedup, XUL flex, empty state, cooldown, manual rescan, shutdown OK",
  );
  await page.close();
}
