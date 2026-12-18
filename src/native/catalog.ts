import { msg } from "./locale";
import { metadata, settings } from "../core/locator";
type Config = ReturnType<typeof settings>;
export const config = (z: any) => settings((k) => z.Prefs.get(k));
export function safePath(
  root: string,
  path: string,
  link: (s: string) => boolean,
  plugin = false,
) {
  if (
    !root.startsWith("/") ||
    !path.startsWith(root + "/") ||
    /[\\:\0-\x1f]/.test(path)
  )
    throw Error(msg("Check the absolute vault path."));
  let part = "";
  for (const name of path.slice(1).split("/")) {
    if (
      !name ||
      name === "." ||
      name === ".." ||
      /^(?:trash|recycle bin|\u56de\u6536\u7ad9)$/i.test(name) ||
      (name.startsWith(".") &&
        !(plugin && name === ".obsidian" && part === root))
    )
      throw Error(msg("Unsafe vault path."));
    part += "/" + name;
    if (link(part)) throw Error(msg("Symlink blocked · ") + name);
  }
  return path;
}
function list(x: unknown): string[] {
  return Array.isArray(x)
    ? x.filter((y) => typeof y === "string")
    : typeof x === "string"
      ? [x]
      : [];
}
// Restrict identity to ordinary prose. Mask whole examples rather than
// joining the fragments on either side into a new, synthetic link.
export function prose(body: string, includeQuotes = true) {
  let fence = "",
    span = "";
  // Quotes require another > on each line. A list continues at the
  // content column of its marker, including across blank lines.
  const containers: ("quote" | number)[] = [];
  return body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((raw) => {
      let column = 0;
      let line = raw.includes("\t")
        ? raw
            .split("\t")
            .map((part, index, parts) => {
              if (index === parts.length - 1) return part;
              column += part.length;
              const spaces = 4 - (column % 4);
              column += spaces;
              return part + " ".repeat(spaces);
            })
            .join("")
        : raw;
      for (const [i, container] of containers.entries()) {
        if (container === "quote") {
          if (/^ {0,3}>/.test(line)) {
            line = line.replace(/^ {0,3}> ?/, "");
            continue;
          }
        } else if (!line.trim() || line.startsWith(" ".repeat(container))) {
          line = line.slice(container);
          continue;
        }
        // Leaving a Markdown container ends its fence implicitly.
        containers.length = i;
        fence = span = "";
        break;
      }
      // Only the opener's own container can close it. A deeper quote
      // inside an example is literal content, never a closing delimiter.
      if (fence) {
        const close = /^ {0,3}(~{3,}|\x60{3,}) *$/.exec(line);
        if (close?.[1].startsWith(fence)) fence = "";
        return "";
      }
      if (!line.trim() && span.startsWith("\x60")) span = "";
      // Prefixes in multiline code or HTML examples are literal text.
      while (!span) {
        const prefix =
          /^ {0,3}(?:> ?|(?:[-+*]|\d{1,9}[.)])(?: {1,4}(?=\S|$)| ))/.exec(
            line,
          )?.[0];
        if (!prefix) break;
        containers.push(prefix.includes(">") ? "quote" : prefix.length);
        line = line.slice(prefix.length);
      }
      if (!includeQuotes && containers.includes("quote")) return "";
      if (!span && line.startsWith("    ")) return "";
      const block = /^ {0,3}(~{3,}|\x60{3,})/.exec(line);
      if (!span && block) {
        fence = block[1];
        return "";
      }
      const tokens = /\\.|<!--|-->|<\/?(?:code|pre)\b[^>]*>|\x60+/gi;
      let result = "",
        start = 0;
      for (const match of line.matchAll(tokens)) {
        const token = match[0].toLowerCase();
        if (!span) {
          result += line.slice(start, match.index) + "\0";
          if (token.startsWith("\x60")) span = token;
          if (token === "<!--") span = "-->";
          if (/^<(pre|code)\b/.test(token))
            span = token.startsWith("<pre") ? "</pre>" : "</code>";
        } else if (token === span) span = "";
        start = match.index! + token.length;
      }
      return result + (span ? "" : line.slice(start));
    })
    .join("\n");
}
export function record(c: Config, path: string, text: string) {
  const rel = path.slice(c.root.length + 1, -3),
    name = rel.split("/").pop()!,
    match = c.filter.exec(name + ".md");
  const { props, body, invalid } = metadata(text.replace(/^\uFEFF/, ""));
  const fields = [...new Set([c.keyword, "citekey"])]
    .filter((k) => Object.hasOwn(props, k))
    .map((k) => props[k]);
  const values = [...new Set(fields.flatMap(list))];
  const ambiguousKey =
    invalid ||
    values.length > 1 ||
    fields.some((v) => typeof v !== "string" || !v || v !== v.trim());
  const explicit = ambiguousKey ? "" : values[0] || "";
  const inferred =
    match && c.strategy === "citekeyregexp"
      ? match[1] || name.replace(/^@/, "")
      : "";
  const keys = [...new Set([...values, inferred].filter(Boolean))];
  const visible = prose(body);
  const labels = visible.match(/\[open\s+in\s+zotero\]/gi) || [];
  const header = visible.split(/%% begin .+? %%/i, 1)[0];
  const links = Array.from(
    header.matchAll(
      /(?<!!)\[open in zotero\]\(zotero:\/\/select\/(library|groups\/\d+)\/items\/([A-Z0-9]{8})\)/gi,
    ),
    (m) => m[1] + "/" + m[2],
  );
  const legacy =
    c.strategy === "zotitemkey" && !labels.length
      ? Array.from(header.matchAll(c.zot), (m) => m[1])
      : [];
  const references = Array.from(
    header.matchAll(
      /zotero:\/\/select\/(library|groups\/\d+)\/items\/([A-Z0-9]{8})/gi,
    ),
    (m) => m[1].toLowerCase() + "/" + m[2].toUpperCase(),
  );
  const uriCount = header.match(/zotero:\/\/select\//gi)?.length || 0;
  const ambiguousURI = labels.length
    ? uriCount !== links.length ||
      references.some((ref) => !links.includes(ref))
    : !!uriCount &&
      (uriCount !== 1 ||
        !legacy.length ||
        /zotero:\/\/select\/groups\//i.test(header));
  const title = list(props.title)[0] || "";
  const aliases = list(props.aliases ?? props.alias);
  const paper =
    explicit ||
    (name.startsWith("@") ? name.slice(1) : links.length ? inferred : "");
  return {
    rel,
    name,
    path,
    eligible:
      !!match ||
      (!c.customFilter &&
        !!(references.length || values.length || legacy.length)),
    explicit,
    ambiguousKey,
    ambiguousURI,
    references,
    keys,
    links,
    labels: labels.length,
    legacy,
    aliases,
    title,
    paper,
    search: [
      rel,
      ...aliases,
      title,
      ...list(props.author),
      ...list(props.authors),
      paper,
    ]
      .join("\n")
      .toLowerCase(),
  };
}
export type Entry = ReturnType<typeof record>;
export type Reference = Pick<Entry, "path" | "rel" | "name">;
export class NoMatch extends Error {}
export function choose(entries: Entry[], identity: string, cite: string) {
  entries = entries.filter((e) => e.eligible);
  // A visible but malformed reference to this item is evidence of a
  // possible duplicate, even if its filename cannot supply a citation key.
  if (entries.some((e) => e.references.includes(identity) && e.ambiguousURI))
    throw Error(msg("Check Open in Zotero, library and citation key."));
  const exact = entries.filter((e) => e.links.includes(identity));
  const candidates = exact.length
    ? exact
    : entries.filter(
        (e) =>
          e.legacy.includes(identity.split("/").pop()!) ||
          (cite && e.keys.some((k) => k.toLowerCase() === cite.toLowerCase())),
      );
  if (!candidates.length)
    throw new NoMatch(msg("No match. Check Open in Zotero and MarkDB."));
  if (candidates.length > 1)
    throw Error(msg("Multiple matches. Check for duplicates."));
  const e = candidates[0];
  if (
    e.ambiguousKey ||
    e.ambiguousURI ||
    e.labels !== e.links.length ||
    e.labels > 1 ||
    (e.labels && !exact.length) ||
    (!exact.length &&
      (e.keys.length > 1 ||
        e.legacy.length > 1 ||
        (e.legacy.length &&
          (!identity.startsWith("library/") ||
            identity !== "library/" + e.legacy[0]))))
  )
    throw Error(msg("Check Open in Zotero, library and citation key."));
  return { path: e.path, fallback: !exact.length && !e.legacy.length };
}
export interface CatalogIO {
  getChildren(path: string): Promise<string[]>;
  stat(
    path: string,
  ): Promise<{ type: string; lastModified: number; size: number }>;
  readUTF8(path: string): Promise<string>;
}
export function catalog(z: any, io: CatalogIO) {
  const symlink = (p: string) => {
    const f = z.File.pathToFile(p);
    try {
      return f.isSymlink();
    } catch (e) {
      if (f.exists()) throw e;
      return false;
    }
  };
  let cache = new Map<string, { stamp: string; entry: Entry }>(),
    current: Entry[] = [],
    updated = 0,
    root = "";
  let scanning: Promise<void> | undefined;
  async function scan(
    c: Config,
    mode: "search" | "match" | "names",
    names?: Reference[],
  ) {
    const strict = mode !== "search";
    const next = new Map<string, { stamp: string; entry: Entry }>();
    async function visit(dir: string) {
      const paths: string[] = await io.getChildren(dir),
        folders: string[] = [];
      let i = 0;
      // Bound concurrent filesystem work. Do not retain note bodies or cache
      // matching decisions across saves. The search cache can tolerate stale data.
      await Promise.all(
        Array.from({ length: Math.min(paths.length, 8) }, async () => {
          while (i < paths.length) {
            const p = paths[i++];
            const base = p.split("/").pop()!;
            if (
              !base ||
              base.startsWith(".") ||
              /^(?:trash|recycle bin|\u56de\u6536\u7ad9)$/i.test(base) ||
              base.includes(".zon-tmp-")
            )
              continue;
            try {
              if (symlink(p)) continue;
              const stat = await io.stat(p);
              if (stat.type === "directory") {
                folders.push(p);
                continue;
              }
              if (stat.type !== "regular" || !/\.md$/i.test(base)) continue;
              if (names)
                names.push({
                  path: p,
                  rel: p.slice(c.root.length + 1, -3),
                  name: base.slice(0, -3),
                });
              if (
                mode === "names" ||
                (mode === "match" && c.customFilter && !c.filter.test(base))
              )
                continue;
              const stamp = stat.lastModified + ":" + stat.size;
              const old = cache.get(p);
              if (!strict && old?.stamp === stamp) {
                next.set(p, old);
                continue;
              }
              safePath(c.root, p, symlink);
              next.set(p, { stamp, entry: record(c, p, await io.readUTF8(p)) });
            } catch (e) {
              if (strict) throw e;
            }
          }
        }),
      );
      for (const folder of folders) {
        try {
          await visit(safePath(c.root, folder, symlink));
        } catch (e) {
          if (strict) throw e;
        }
      }
    }
    safePath(c.root, c.root + "/check", symlink);
    await visit(c.root);
    return next;
  }
  // Only a complete, strict walk can prove a name is unique. Reuse the
  // names collected by export checks, never the best-effort search index.
  let display: { root: string; rows: Reference[]; expires: number } | undefined;
  let pending: { root: string; task: Promise<Reference[]> } | undefined;
  let vaultVersion = 0;
  let generation = 0,
    published = 0;
  function invalidateLinks() {
    published = ++generation;
    display = pending = undefined;
  }
  function clearSearch() {
    root = "";
    current = [];
    updated = 0;
    scanning = undefined;
    cache.clear();
  }
  function invalidateVault() {
    vaultVersion++;
    invalidateLinks();
    clearSearch();
  }
  const cachedNames = (dir: string) =>
    display?.root === dir && Date.now() < display.expires
      ? display.rows
      : undefined;
  function remember(c: Config, rows: Reference[], id: number) {
    // An older display walk can finish before an overlapping export check,
    // but must never replace a newer result or undo invalidation.
    if (id > published && c.root === config(z).root) {
      published = id;
      display = { root: c.root, rows, expires: Date.now() + 20000 };
    }
  }
  async function references() {
    const c = config(z);
    if (!c.root) return [];
    const version = vaultVersion;
    const names: Reference[] = [];
    const id = ++generation;
    await scan(c, "names", names);
    remember(c, names, id);
    return version === vaultVersion && c.root === config(z).root ? names : [];
  }
  return {
    symlink,
    configured: () => !!config(z).root,
    invalidateLinks,
    invalidateVault,
    // Opening and exporting always recheck the filesystem. Only display
    // can use the synchronous snapshot or join an in-flight display lookup.
    references,
    displayReferences() {
      const { root } = config(z);
      if (!root) return [];
      const rows = cachedNames(root);
      if (rows) return rows;
      if (pending?.root === root) return pending.task;
      const task: Promise<Reference[]> = references()
        .then(() =>
          pending?.task === task && config(z).root === root
            ? (cachedNames(root) ?? [])
            : [],
        )
        .finally(() => {
          if (pending?.task === task) pending = undefined;
        });
      pending = { root, task };
      return task;
    },
    async match(
      c: Config,
      identity: string,
      cite: string,
      names?: Reference[],
    ) {
      const id = ++generation;
      const version = vaultVersion;
      const fresh = await scan(c, "match", names);
      if (version !== vaultVersion || c.root !== config(z).root)
        throw Error(msg("Export cancelled."));
      if (names) remember(c, names, id);
      for (const [path, row] of fresh) cache.set(path, row);
      return choose(
        Array.from(fresh.values(), (v) => v.entry),
        identity,
        cite,
      );
    },
    async entries() {
      const c = config(z);
      if (!c.root) return [];
      if (root !== c.root) {
        clearSearch();
        root = c.root;
      }
      const version = vaultVersion;
      const live = () =>
        version === vaultVersion &&
        root === c.root &&
        config(z).root === c.root;
      if (Date.now() - updated > 20000 && !scanning) {
        scanning = scan(c, "search")
          .then((result) => {
            if (!live()) return;
            cache = result;
            current = Array.from(cache.values(), (v) => v.entry);
            updated = Date.now();
          })
          .catch((e) => {
            if (live()) updated = Date.now();
            z.debug("[ObsidianLiveNote] index: " + e);
          })
          .finally(() => {
            if (version === vaultVersion && root === c.root)
              scanning = undefined;
          });
      }
      if (!current.length) await scanning;
      return live() ? current : [];
    },
  };
}
export type Catalog = ReturnType<typeof catalog>;
export function suggest(entries: Entry[], query: string, paper: boolean) {
  const q = query.toLowerCase().trim();
  const counts = new Map<string, number>();
  const top: { label: string; detail: string; value: string; rank: number }[] =
    [];
  for (const e of entries) {
    const key = e.name.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const e of entries) {
    const { name, rel, aliases } = e;
    const key = paper ? e.paper : name;
    if (
      !key ||
      /[\[\]|#^\n]/.test(rel + key) ||
      (paper && (counts.get(name.toLowerCase()) !== 1 || !e.eligible))
    )
      continue;
    if (q && !e.search.includes(q)) continue;
    const alias =
      q &&
      aliases.find((a) => a.toLowerCase().includes(q) && !/[\[\]|\n]/.test(a));
    const target = paper
      ? name
      : counts.get(name.toLowerCase())! > 1
        ? rel
        : name;
    const label = paper
      ? target
      : alias && !name.toLowerCase().includes(q)
        ? alias
        : name;
    const rank =
      (key.toLowerCase() === q || (alias && alias.toLowerCase() === q)
        ? 0
        : key.toLowerCase().startsWith(q) ||
            (alias && alias.toLowerCase().startsWith(q))
          ? 2
          : 4) + (paper && !e.links.length ? 1 : 0);
    top.push({
      rank,
      label,
      detail: paper
        ? [aliases.join(", "), e.title || rel].filter(Boolean).join(" · ")
        : rel + ".md",
      value:
        "[[" + target + (!paper && label !== name ? "|" + label : "") + "]]",
    });
  }
  return top
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.label.localeCompare(b.label) ||
        a.detail.localeCompare(b.detail),
    )
    .slice(0, 8);
}
