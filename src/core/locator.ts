import { parse } from "yaml";
// Do not interpret examples in frontmatter as Markdown links. A broken
// header cannot silently turn into a filename-only authorization.
export function metadata(text: string) {
  const empty: Record<string, unknown> = {};
  if (!/^---[ \t]*\r?\n/.test(text))
    return { props: empty, body: text, invalid: false };
  const front = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (!front) return { props: empty, body: "", invalid: true };
  const body = text.slice(front[0].length);
  try {
    const props =
      parse(front[1], { schema: "failsafe", maxAliasCount: 10 }) ?? empty;
    if (typeof props === "object" && !Array.isArray(props))
      return { props: props as Record<string, unknown>, body, invalid: false };
  } catch {}
  return { props: empty, body, invalid: true };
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
    customFilter:
      pref<string>("filefilterstrategy", "default") === "customfileregexp",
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
