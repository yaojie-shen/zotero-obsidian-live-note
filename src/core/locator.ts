import { isMap, isScalar, parseDocument } from "yaml";
export function metadata(text: string) {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  text = text.slice(bom);
  const props: Record<string, unknown> = {};
  if (!/^---[ \t]*(?:\r?\n|\r)/.test(text)) return { props, body: text };
  const raw = /^(---[ \t]*(?:\r?\n|\r))([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (!raw) return { props, body: text, invalid: true };
  const body = text.slice(raw[0].length);
  try {
    const doc = parseDocument(raw[2], { schema: "failsafe" });
    if (doc.errors.length || (doc.contents && !isMap(doc.contents)))
      return { props, body, invalid: true };
    const fields: Record<string, unknown> =
      doc.toJS({ maxAliasCount: 10 }) || {};
    // Keep original offsets so a custom pattern must capture the actual
    // scalar, not a comment or an example embedded in a display string.
    const offset = bom + raw[1].length;
    const ranges = [];
    if (isMap(doc.contents)) {
      for (const { key, value } of doc.contents.items) {
        if (!isScalar(key) || !value?.range || !key.range) continue;
        ranges.push({
          name: String(key.value),
          start: offset + key.range[0],
          valueStart: offset + value.range[0],
          end: offset + value.range[1],
          scalar: isScalar(value) ? value.value : undefined,
        });
      }
    }
    return { props: fields, body, ranges };
  } catch {
    return { props, body, invalid: true };
  }
}
export function settings(get: (key: string) => any, strict = false) {
  function pref<T>(name: string, d: T): T {
    return get("obsidianlive." + name) ?? get("mdbc." + name) ?? d;
  }
  function pattern(
    value: string,
    fallback: string,
    flags: string,
    capture = false,
  ) {
    if (strict) {
      if (typeof value !== "string" || (value && !value.trim())) throw Error();
      const re = new RegExp(value || fallback, flags);
      // An empty alternative reveals the number of capture slots without
      // guessing a filename or requiring a particular Zotero item.
      if (
        re.test("") ||
        (capture && new RegExp("(?:" + re.source + ")|").exec("")!.length < 2)
      )
        throw Error();
      return re;
    }
    try {
      const re = new RegExp(value || fallback, flags);
      if (!re.test("")) return re;
    } catch {
      /* Ignore malformed custom expressions. */
    }
    return new RegExp(fallback, flags);
  }
  const directory = pref<unknown>("sourcedir", "");
  const root = (typeof directory === "string" ? directory : "").replace(
    /\/+$/,
    "",
  );
  const filterMode = pref<string>("filefilterstrategy", "default");
  const custom = filterMode === "customfileregexp";
  const filter = custom ? pref<string>("filepattern", "") : "";
  const strategy = pref<string>("matchstrategy", "citekeyregexp");
  const keyword =
    pref<string>("yamlkeyword", "") ||
    pref<string>("bbtyamlkeyword", "") ||
    "citekey";
  if (
    strict &&
    (!["default", "defaultfileregexp", "customfileregexp"].includes(
      filterMode,
    ) ||
      (custom && !filter) ||
      !["citekeyregexp", "citekeyyaml", "zotitemkey"].includes(strategy) ||
      typeof keyword !== "string" ||
      !keyword.trim())
  )
    throw Error();
  return {
    root,
    filter: pattern(
      filter,
      "^@.+\\.md$",
      "i",
      custom && strategy === "citekeyregexp",
    ),
    strategy,
    keyword,
    zot: pattern(
      strict && strategy !== "zotitemkey"
        ? ""
        : pref<string>("zotkeyregexp", ""),
      "/items/(\\w+)\\)",
      "gi",
      true,
    ),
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
export function obsidianURI(
  { root, vault, file }: ReturnType<typeof settings>,
  path: string,
) {
  return (
    "obsidian://open?" +
    (file
      ? "vault=" +
        encodeURIComponent(vault) +
        "&file=" +
        encodeURIComponent(path.slice(root.length + 1))
      : "path=" + encodeURIComponent(path))
  );
}
