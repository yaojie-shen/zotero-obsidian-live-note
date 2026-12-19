import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import path from "node:path";
import { build } from "esbuild";
import { zipSync, unzipSync } from "fflate";
import assert from "node:assert/strict";
const root = "dist/package/",
  content = root + "chrome/content/";
fs.rmSync(root, { recursive: true, force: true });
fs.cpSync("addon", root, { recursive: true });
fs.copyFileSync("LICENSE", root + "LICENSE");
const vendors = new Set();
for (const name of ["host", "template"]) {
  const bundle = await build({
    metafile: true,
    entryPoints: [name === "template" ? "src/core/template.ts" : "src/host.ts"],
    outfile: content + "scripts/" + name + ".js",
    bundle: true,
    globalName: name === "template" ? "Template" : "LiveHost",
    define:
      name === "template" ? { self: "globalThis", global: "globalThis" } : {},
    target: "firefox115",
    minify: true,
    legalComments: "inline",
  });
  for (const file of Object.keys(bundle.metafile.inputs)) {
    const vendor = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1];
    if (vendor) vendors.add(vendor);
  }
}
assert(vendors.has("markdown-it"), "Missing offline Markdown tokenizer");
const lock = JSON.parse(fs.readFileSync("package-lock.json"));
// The prebuilt Nunjucks browser bundle hides these modules from esbuild.
vendors.add("a-sync-waterfall");
vendors.add("asap");
const notices = [];
for (const vendor of [...vendors].sort()) {
  const dir = path.join("node_modules", vendor);
  const { version, license } = JSON.parse(
    fs.readFileSync(path.join(dir, "package.json")),
  );
  const locked = lock.packages[dir];
  assert(
    locked?.integrity && locked.version === version,
    "Unlocked dependency: " + vendor,
  );
  assert.equal(locked.license, license, vendor);
  const name = fs
    .readdirSync(dir)
    .find((f) => /^(license(-mit)?|licence|copying)(\.(md|txt))?$/i.test(f));
  assert(name, "No license text found for " + vendor);
  notices.push(
    vendor +
      " " +
      version +
      " (" +
      license +
      ")\n" +
      fs.readFileSync(path.join(dir, name), "utf8"),
  );
}
// Minification drops these upstream comments, including the MIT terms.
function embeddedNotice(label, file, pattern) {
  const text = fs.readFileSync(path.join("node_modules", file), "utf8");
  const notice = text.match(pattern)?.[0];
  assert(
    notice?.includes("Permission is hereby granted"),
    "Review license for " + label,
  );
  notices.push(label + "\n" + notice);
}
embeddedNotice(
  "events in Nunjucks (MIT)",
  "nunjucks/browser/nunjucks.js",
  /\/\/ Copyright Joyent,[\s\S]*?USE OR OTHER DEALINGS IN THE SOFTWARE\./,
);
embeddedNotice(
  "collapse-whitespace in Turndown (MIT)",
  "turndown/lib/turndown.browser.es.js",
  /\/\*\*\s+\* The collapseWhitespace function is adapted[\s\S]*?\*\//,
);
fs.writeFileSync(root + "THIRD-PARTY-NOTICES.txt", notices.join("\n\n"));
const files = {};
for (const path of fs.readdirSync(root, { recursive: true }).sort())
  if (
    fs.statSync(root + path).isFile() &&
    !path.split("/").some((p) => p.startsWith("."))
  )
    files[path] = fs.readFileSync(root + path);
const dest = "dist/zotero-obsidian-live-note.xpi";
const xpi = zipSync(files, { mtime: new Date(2000, 0, 1) });
const data = unzipSync(xpi);
const manifest = JSON.parse(Buffer.from(data["manifest.json"]).toString());
const zotero = manifest.applications?.zotero;
assert(
  !Object.keys(data).some((path) =>
    /\/(?:editor\.|fonts\/|katex|scripts\/(?:editor|errors)\.)/i.test(path),
  ),
);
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
  "prefs.js",
  "LICENSE",
  "THIRD-PARTY-NOTICES.txt",
  ...["en-US", "zh-CN"].map((l) => "chrome/locale/" + l + "/native.json"),
  ...[
    "native.css",
    "preferences.js",
    "preferences.xhtml",
    "scripts/host.js",
    "scripts/template.js",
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
const pkg = JSON.parse(fs.readFileSync("package.json"));
assert.equal(
  pkg.dependencies["markdown-it"],
  lock.packages["node_modules/markdown-it"].version,
);
assert.equal(
  Buffer.from(data["THIRD-PARTY-NOTICES.txt"]).toString(),
  notices.join("\n\n"),
);
vm.runInNewContext(
  Buffer.from(data["chrome/content/scripts/host.js"]).toString(),
);
assert.equal(path.basename(dest), pkg.name + ".xpi");
assert.equal(pkg.name, lock.name);
assert.equal(pkg.name, lock.packages[""].name);
assert.equal(pkg.homepage, manifest.homepage_url);
assert.equal(
  zotero.update_url,
  pkg.homepage + "/releases/latest/download/update.json",
);
for (const v of [pkg.version, lock.version, lock.packages[""].version])
  assert.equal(v, manifest.version);
for (const file of Object.keys(data))
  assert(
    !/^(tests?|src|node_modules)\/|\.map$|\.DS_Store|\.sqlite$|\.md$/i.test(
      file,
    ),
    file,
  );
const { id, update_url, ...compatibility } = zotero;
const update = {
  version: manifest.version,
  update_link: new URL(path.basename(dest), update_url).href,
  update_hash: "sha256:" + createHash("sha256").update(xpi).digest("hex"),
  applications: { zotero: compatibility },
};
fs.writeFileSync(dest, xpi);
fs.writeFileSync(
  "dist/update.json",
  JSON.stringify({ addons: { [id]: { updates: [update] } } }, null, 2) + "\n",
);
console.log(
  dest,
  Object.keys(data).length,
  "entries",
  fs.statSync(dest).size,
  "bytes",
);
