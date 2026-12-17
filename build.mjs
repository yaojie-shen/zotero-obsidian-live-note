import fs from "node:fs";
import vm from "node:vm";
import { build } from "esbuild";
import { zipSync, unzipSync } from "fflate";
import assert from "node:assert/strict";
const root = "dist/package/",
  content = root + "chrome/content/";
fs.rmSync(root, { recursive: true, force: true });
fs.cpSync("addon", root, { recursive: true });
fs.cpSync("addon/chrome/locale", root + "locale", { recursive: true });
for (const name of ["host", "editor", "template"])
  await build({
    entryPoints: [
      name === "template"
        ? "src/core/template.ts"
        : name === "host"
          ? "src/host.ts"
          : "src/editor/index.ts",
    ],
    outfile: content + "scripts/" + name + ".js",
    bundle: true,
    globalName:
      name === "template"
        ? "Template"
        : name === "host"
          ? "LiveHost"
          : undefined,
    define:
      name === "template" ? { self: "globalThis", global: "globalThis" } : {},
    target: "firefox115",
    minify: true,
    legalComments: "inline",
  });
const katex = "node_modules/katex/dist/";
fs.mkdirSync(content + "fonts");
const css = fs
  .readFileSync(katex + "katex.min.css", "utf8")
  .replace(/,url\([^)]+\.(woff|ttf)\) format\("[^"]+"\)/g, "");
for (const [, path] of css.matchAll(/url\(([^)]+)\)/g)) {
  assert(path.endsWith(".woff2"));
  fs.copyFileSync(katex + path, content + path);
}
fs.writeFileSync(content + "katex.css", css);
fs.copyFileSync("node_modules/katex/LICENSE", content + "KaTeX-LICENSE");
for (const library of ["nunjucks", "moment", "turndown"])
  fs.copyFileSync(
    "node_modules/" + library + "/LICENSE",
    content + library + "-LICENSE",
  );
const files = {};
for (const path of fs.readdirSync(root, { recursive: true }))
  if (fs.statSync(root + path).isFile())
    files[path] = fs.readFileSync(root + path);
const dest = "dist/zotero-obsidian-live.xpi";
const xpi = zipSync(files);
const data = unzipSync(xpi);
const manifest = JSON.parse(Buffer.from(data["manifest.json"]).toString());
const zotero = manifest.applications?.zotero;
assert(zotero, "Missing applications.zotero");
assert.equal(zotero.id, "obsidian-live-note@yaojie.local");
assert.equal(zotero.strict_min_version, "7.0");
assert.equal(zotero.strict_max_version, "10.*");
assert(
  typeof zotero.update_url === "string" &&
    URL.canParse(zotero.update_url) &&
    new URL(zotero.update_url).protocol === "https:",
  "applications.zotero.update_url must be a valid HTTPS URL",
);
for (const size of [16, 20, 48, 96])
  assert(manifest.icons?.[size], "Missing manifest icon size " + size);
for (const path of Object.values(manifest.icons))
  assert(
    typeof path === "string" && Object.hasOwn(data, path) && data[path].length,
    "Missing icon " + path,
  );
for (const path of [
  "bootstrap.js",
  ...["en-US", "zh-CN"].flatMap((l) => [
    "chrome/locale/" + l + "/obsidianlivenote.ftl",
    "locale/" + l + "/obsidianlivenote.ftl",
  ]),
  ...[
    "editor.html",
    "scripts/host.js",
    "scripts/template.js",
    "scripts/editor.js",
    "scripts/errors.js",
    "katex.css",
    "editor.css",
    ...["16", "20", "16-dark", "20-dark"].map(
      (n) => "icons/obsidian-" + n + ".svg",
    ),
    ...Array.from(css.matchAll(/url\(([^)]+)\)/g), (m) => m[1]),
  ].map((p) => "chrome/content/" + p),
])
  assert(data[path]?.length, path);
// The renderer must work without Node, a DOM, or any Zotero globals.
const template = Buffer.from(
  data["chrome/content/scripts/template.js"],
).toString();
const json = JSON.stringify({
  source: '{% persist "x" %}{{ date | format("YYYY-MM-DD") }}{% endpersist %}',
  data: { date: "October 2021" },
});
assert.equal(
  vm.runInNewContext(template + "\nTemplate.render(json)", { json }),
  "%% begin x %%2021-10-01%% end x %%",
);
fs.writeFileSync(dest, xpi);
console.log(
  dest,
  Object.keys(data).length,
  "entries",
  Object.keys(data).filter((p) => p.endsWith("woff2")).length,
  "fonts",
  fs.statSync(dest).size,
  "bytes",
);
