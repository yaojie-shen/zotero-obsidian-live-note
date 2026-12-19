import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { unzipSync } from "fflate";

const tag = process.argv[2];
assert.match(tag, /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const version = tag.slice(1);
const pkg = JSON.parse(readFileSync("package.json"));
const lock = JSON.parse(readFileSync("package-lock.json"));
const source = readFileSync("addon/manifest.json");
const manifest = JSON.parse(source);

assert.equal(pkg.name, "zotero-obsidian-live-note");
for (const entry of [pkg, lock, lock.packages[""]]) {
  assert.equal(entry.name, pkg.name);
  assert.equal(entry.version, version);
}
assert.equal(manifest.version, version);

const homepage = "https://github.com/yaojie-shen/zotero-obsidian-live-note";
const download = homepage + "/releases/latest/download/";
const { id, update_url, ...compatibility } = manifest.applications.zotero;
assert.equal(id, "obsidian-live-note@yaojie.local");
assert.equal(update_url, download + "update.json");
assert.equal(manifest.homepage_url, homepage);
assert.equal(pkg.homepage, homepage);
assert.equal(pkg.license, "MIT");
assert.equal(lock.packages[""].license, pkg.license);

const filename = pkg.name + ".xpi";
assert.deepEqual(readdirSync("dist").sort(), [
  "package",
  "update.json",
  filename,
]);
for (const file of [filename, "update.json"])
  assert(lstatSync("dist/" + file).isFile(), "Expected regular file: " + file);

const xpi = readFileSync("dist/" + filename);
const files = unzipSync(xpi);
assert(readFileSync("LICENSE").equals(files.LICENSE));
const notices = Buffer.from(files["THIRD-PARTY-NOTICES.txt"]).toString();
for (const label of [
  "events in Nunjucks (MIT)",
  "collapse-whitespace in Turndown (MIT)",
  ...["a-sync-waterfall", "asap", "markdown-it", "nunjucks", "turndown"].map(
    (name) => name + " " + lock.packages["node_modules/" + name].version,
  ),
])
  assert(notices.includes(label), "Missing license notice for " + label);
assert(
  source.equals(files["manifest.json"]),
  "Packaged manifest differs from source",
);
const staged = readdirSync("dist/package", { recursive: true })
  .filter((path) => lstatSync("dist/package/" + path).isFile())
  .sort();
assert.deepEqual(Object.keys(files).sort(), staged);
for (const path of staged)
  assert(readFileSync("dist/package/" + path).equals(files[path]), path);

const update = {
  version,
  update_link: download + filename,
  update_hash: "sha256:" + createHash("sha256").update(xpi).digest("hex"),
  applications: { zotero: compatibility },
};
assert.deepEqual(JSON.parse(readFileSync("dist/update.json")), {
  addons: { [id]: { updates: [update] } },
});
console.log(tag, filename, update.update_hash);
