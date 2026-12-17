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
  function pattern(value: string, fallback: string, flags: string) {
    try {
      const re = new RegExp(value || fallback, flags);
      if (!re.test("")) return re;
    } catch {
      /* Ignore malformed custom expressions. */
    }
    return new RegExp(fallback, flags);
  }
  const root = pref<string>("sourcedir", "").replace(/\/+$/, "");
  return {
    root,
    customFilter: pref<string>("filefilterstrategy","default") === "customfileregexp",
    filter: pattern(
      pref<string>("filefilterstrategy", "default") === "customfileregexp"
        ? pref<string>("filepattern", "")
        : "",
      "^@.+\\.md$",
      "i",
    ),
    strategy: pref<string>("matchstrategy", "citekeyregexp"),
    keyword:
      pref<string>("yamlkeyword", "") ||
      pref<string>("bbtyamlkeyword", "") ||
      "citekey",
    zot: pattern(pref<string>("zotkeyregexp", ""), "/items/(\\w+)\\)", "gi"),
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
  register(path: string, key = "", itemKey = "") {
    this.paths.set(path.slice(this.config.root.length + 1).toLowerCase(), path);
    add(this.names, path.split("/").pop()!, path);
    add(this.cite, key, path);
    add(this.items, itemKey, path);
  }
  async scan(
    io: {
      getChildren: (dir: string) => Promise<string[]>;
      stat: (path: string) => Promise<{ type: string }>;
      readUTF8: (path: string) => Promise<string>;
    },
    dir = this.config.root,
  ) {
    if (!dir) return;
    const { filter, strategy, keyword, zot } = this.config;
    let children: string[];
    try {
      children = await io.getChildren(dir);
    } catch {
      return;
    }
    for (const p of children.sort()) {
      const name = p.split("/").pop()!;
      if (name.startsWith(".") || name.includes(".zon-tmp-")) continue;
      let type: string;
      try {
        type = (await io.stat(p)).type;
      } catch {
        continue;
      }
      if (type === "directory") {
        await this.scan(io, p);
        continue;
      }
      if (type !== "regular") continue;
      this.register(p);
      const m = filter.exec(name);
      if (!m || !name.toLowerCase().endsWith(".md")) continue;
      if (strategy === "citekeyregexp") {
        const key = m[1] || name.replace(/^@|\.md$/gi, "");
        if (key) add(this.cite, key, p);
        if (m[1]) continue;
      }
      let text: string;
      try {
        text = await io.readUTF8(p);
      } catch {
        continue;
      }
      if (strategy === "zotitemkey") {
        for (const match of text.matchAll(zot)) add(this.items, match[1], p);
      } else add(this.cite, String(properties(text)[keyword] || ""), p);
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
