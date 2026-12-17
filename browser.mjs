import { hostTest } from "./host-browser.mjs";
import { chromium } from "playwright-core";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const root = process.env.VAULT;
assert(root, "Set VAULT to the read-only benchmark vault");
fs.mkdirSync(".tmp", { recursive: true });
process.env.TMPDIR = process.cwd() + "/.tmp";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--disable-background-networking"],
});
try {
  await hostTest(browser);
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  page.setDefaultNavigationTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e);
    console.error(e);
  });
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 150));
  });
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  const url = pathToFileURL("dist/package/chrome/content/editor.html").href;
  await page.goto(url);
  // Toolbar actions must also work before the first host message.
  await page.evaluate(() => {
    window.addEventListener("message", ({ data }) => {
      if (
        data.channel === "obsidianlivenote" &&
        data.type === "action" &&
        data.name === "scan"
      )
        window.earlyAction = true;
    });
    document.querySelector("#scan").click();
  });
  await page.waitForFunction(() => window.earlyAction);
  await page.setContent(
    '<body style="margin:0">' +
      ["", "-dark"]
        .map(
          (mode) =>
            '<div style="padding:12px;background:' +
            (mode ? "#202124" : "white") +
            '">' +
            [1, 4]
              .map((scale) =>
                [20, 16]
                  .map(
                    (size) =>
                      '<img style="margin:8px;vertical-align:middle" width="' +
                      size * scale +
                      '" src="icons/obsidian-' +
                      size +
                      mode +
                      '.svg">',
                  )
                  .join(""),
              )
              .join("") +
            "</div>",
        )
        .join(""),
  );
  await page.screenshot({
    path: ".tmp/icons.png",
    clip: { x: 0, y: 0, width: 300, height: 240 },
  });
  assert(
    process.env.TEST_NOTES,
    "Set TEST_NOTES to comma-separated fixture keys",
  );
  for (const key of process.env.TEST_NOTES.split(",")) {
    const name = "@" + key + ".md",
      text = fs.readFileSync(root + "/sample/out/" + name, "utf8");
    const assets = {};
    for (const [, p] of text.matchAll(/!\[\[([^|\]]+)/g))
      assets[p] =
        "data:image/png;base64," +
        fs
          .readFileSync(
            root + "/" + (p.includes("/") ? p : "sample/media/" + p),
          )
          .toString("base64");
    for (const width of [360, 960])
      for (const colorScheme of ["light", "dark"]) {
        await page.setViewportSize({ width, height: 840 });
        await page.emulateMedia({ colorScheme });
        await page.goto(url + "?" + width + colorScheme + key);
        await page.evaluate(
          ({ assets, name, text }) => {
            window.edits = [];
            const channel = "obsidianlivenote";
            window.addEventListener("message", ({ data }) => {
              if (data?.channel !== channel) return;
              if (data.type === "action") {
                if (data.name === "edit") window.current = data.value;
                if (data.name === "save") edits.push(window.current);
              }
              if (data.type === "asset") {
                window.postMessage(
                  {
                    channel,
                    token: "",
                    type: "assetResult",
                    id: data.id,
                    src: assets[data.ref],
                  },
                  "*",
                );
              }
              if (data.type === "error") console.error(data.message);
            });
            window.postMessage(
              {
                channel,
                token: "",
                type: "load",
                docID: 1,
                paths: [name],
                file: name,
                text,
              },
              "*",
            );
            window.postMessage(
              { channel, token: "", type: "status", message: "Saved" },
              "*",
            );
          },
          { assets, name, text },
        );
        await page.waitForFunction(
          () => document.querySelector("#status").textContent === "Saved",
        );
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(180);
        const shot = (s) =>
          page.screenshot({
            path: ".tmp/" + key.slice(0, 2) + width + colorScheme + s + ".png",
          });
        await shot("");
        if (key.startsWith("alpha")) {
          const quote = page
            .locator(".quote blockquote")
            .filter({ hasText: "Sample observation" });
          await quote.waitFor();
          assert((await quote.innerText()).includes("Example prediction"));
          assert.equal(await quote.count(), 1);
        }
        // Inspect the full document, including blocks virtualized out of the initial viewport.
        const counts = await page.evaluate(async () => {
          const scroll = document.querySelector(".cm-scroller");
          let errors = 0;
          const seen = new Set();
          for (let y = 0; y < scroll.scrollHeight; y += 550) {
            scroll.scrollTop = y;
            await new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            );
            for (const formula of document.querySelectorAll(".katex"))
              seen.add(formula);
            errors += document.querySelectorAll(".katex-error").length;
            if (document.body.innerText.includes("%% begin omega"))
              throw Error("Visible persistence marker");
            if (scroll.scrollWidth > scroll.clientWidth)
              throw Error("Horizontal overflow at " + y);
          }
          scroll.scrollTop = 0;
          return [seen.size, errors];
        });
        assert(counts[0] > 2);
        assert.equal(counts[1], 0);
        await page.waitForTimeout(100);
        for (const title of ["Metadata", "Abstract"]) {
          const summary = page.locator("summary", { hasText: title }).first();
          assert.equal(
            await summary.evaluate((e) => e.parentElement.open),
            false,
          );
          await summary.click();
          assert(await summary.evaluate((e) => e.parentElement.open));
          await summary.click();
        }
        assert(
          await page.evaluate(
            () =>
              !document.body.innerText.includes("%% begin omega") &&
              editor.text().includes("%% begin omega"),
          ),
        );
        await page.evaluate(() =>
          editor.focus(editor.text().indexOf("$$") - 1),
        );
        const formula = page.locator(".formula .katex").first();
        await formula.scrollIntoViewIfNeeded();
        await shot("-math");
        await formula.click();
        await page.waitForFunction(() =>
          document.querySelector(".cm-content").innerText.includes("$$"),
        );
        await page.evaluate(() =>
          editor.focus(editor.text().indexOf("\n\n") + 1),
        );
        await page.evaluate(() =>
          editor.focus(editor.text().indexOf("$$") - 1),
        );
        await formula.waitFor({ state: "attached" });
        await page.evaluate(() =>
          editor.focus(editor.text().indexOf("\n\n") + 1),
        );
        await page
          .locator(".preview.callout")
          .first()
          .locator("button.edit")
          .click();
        assert(
          await page
            .locator(".cm-content")
            .innerText()
            .then((s) => s.includes("> [!info]")),
        );
        await page.evaluate(() =>
          editor.focus(editor.text().indexOf("\n\n") + 1),
        );
        await page.locator("summary", { hasText: "Metadata" }).waitFor();
        for (const [i, p] of Object.keys(assets).entries()) {
          await page.evaluate(
            (p) => editor.focus(editor.text().indexOf(p) - 4),
            p,
          );
          const img = page.locator('img[data-asset="' + p + '"]');
          await img.scrollIntoViewIfNeeded();
          await img.evaluate((i) => i.decode());
          assert(
            await img.evaluate(
              (i) => i.naturalWidth > 0 && i.width <= innerWidth,
            ),
          );
          if (!i) await shot("-image");
        }
        assert.equal(await page.locator(".katex-error").count(), 0);
        assert(
          await page.evaluate(
            () =>
              document.querySelector(".cm-scroller").scrollWidth <=
                innerWidth &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.evaluate(() => editor.focus(editor.text().length));
        await page.keyboard.insertText("test");
        await page.keyboard.press(
          process.platform === "darwin" ? "Meta+s" : "Control+s",
        );
        await page.waitForFunction(
          () =>
            edits.at(-1) === editor.text() && editor.text().endsWith("test"),
        );
        assert(
          await page.evaluate((text) => editor.text() === text + "test", text),
        );
        console.log(
          key,
          width,
          colorScheme,
          Object.keys(assets).length,
          "images, zero math errors or overflow",
        );
      }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
