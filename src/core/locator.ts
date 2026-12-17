import { parse } from "yaml";
export function properties(text: string): Record<string, unknown> {
  const raw = /^---\s*?\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (raw?.index === 0)
    try {
      return parse(raw[1], { schema: "failsafe", maxAliasCount: 10 }) || {};
    } catch {}
  return {};
}
export function settings(get: (key: string) => any) {
  function pref<T>(name: string, d: T): T {
    return get("obsidianlive." + name) ?? get("mdbc." + name) ?? d;
  }
  const root = pref<string>("sourcedir", "").replace(/\/+$/, "");
  return {
    root,
    filter: new RegExp(
      pref<string>("filefilterstrategy", "default") === "customfileregexp"
        ? pref<string>("filepattern", "^@.+\\.md$")
        : "^@.+\\.md$",
      "i",
    ),
    strategy: pref<string>("matchstrategy", "citekeyregexp"),
    keyword:
      pref<string>("yamlkeyword", pref<string>("bbtyamlkeyword", "citekey")) ||
      "citekey",
    zot: new RegExp(pref<string>("zotkeyregexp", "/items/(\\w+)\\)"), "gi"),
    vault: pref<string>("obsidianvaultname", "") || root.split("/").pop()!,
    file: pref<boolean>("obsidianresolvewithfile", false),
  };
}
export function citation(item: any, bbt?: any) {
  try {
    const key = item.getField("citationKey");
    if (key) return key;
  } catch {}
  return (
    /^Citation Key:\s*(\S+)/im.exec(item.getField("extra"))?.[1] ||
    bbt?.KeyManager?.get(item.id)?.citationKey ||
    ""
  );
}
type Index = Map<string, string[]>;
function add(map: Index, key: string, path: string) {
  if (!key) return;
  const k = key.toLowerCase(),
    arr = map.get(k) || [];
  if (!arr.includes(path)) arr.push(path);
  map.set(k, arr);
}
export class Vault {
  paths = new Map<string, string>();
  names: Index = new Map();
  cite: Index = new Map();
  items: Index = new Map();
  constructor(public config: ReturnType<typeof settings>) {}
  async scan(
    io: {
      getChildren: (dir: string) => Promise<string[]>;
      stat: (path: string) => Promise<{ type: string }>;
      readUTF8: (path: string) => Promise<string>;
    },
    dir = this.config.root,
  ) {
    if (!dir) throw Error("Set MarkDB sourcedir first");
    const { root, filter, strategy, keyword, zot } = this.config;
    for (const p of (await io.getChildren(dir)).sort()) {
      const name = p.split("/").pop()!;
      if (name.startsWith(".") || name.includes(".zon-tmp-")) continue;
      const { type } = await io.stat(p);
      if (type === "directory") {
        await this.scan(io, p);
        continue;
      }
      if (type !== "regular") continue;
      this.paths.set(p.slice(root.length + 1).toLowerCase(), p);
      add(this.names, name, p);
      const m = filter.exec(name);
      if (!m || !name.toLowerCase().endsWith(".md")) continue;
      if (strategy === "zotitemkey") {
        for (const match of (await io.readUTF8(p)).matchAll(zot))
          add(this.items, match[1], p);
      } else {
        const key =
          strategy === "citekeyyaml"
            ? ""
            : m[1] || name.replace(/^@|\.md$/gi, "");
        if (key) add(this.cite, key, p);
        if (!key || !m[1])
          add(
            this.cite,
            String(properties(await io.readUTF8(p))[keyword] || ""),
            p,
          );
      }
    }
  }
  find(key: string, id: string) {
    return (
      (this.config.strategy === "zotitemkey"
        ? this.items.get(id.toLowerCase())
        : this.cite.get(key.toLowerCase())) || []
    );
  }
  asset(ref: string, note: string) {
    let key = ref.toLowerCase();
    try {
      key = decodeURIComponent(ref).toLowerCase();
    } catch {}
    const parts = note
      .slice(this.config.root.length + 1)
      .split("/")
      .slice(0, -1);
    for (const part of key.split("/"))
      if (part === "..") parts.pop();
      else if (part !== ".") parts.push(part);
    return (
      this.paths.get(parts.join("/").toLowerCase()) ||
      this.paths.get(key) ||
      this.names.get(key.split("/").pop()!)?.[0]
    );
  }
  uri(path: string, wiki = false) {
    const { root, vault, file } = this.config,
      enc = encodeURIComponent;
    return (
      "obsidian://open?" +
      (wiki || file
        ? "vault=" +
          enc(vault) +
          "&file=" +
          enc(path.startsWith(root + "/") ? path.slice(root.length + 1) : path)
        : "path=" + enc(path))
    );
  }
}
