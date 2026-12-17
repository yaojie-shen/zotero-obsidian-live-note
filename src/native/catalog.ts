import MarkdownIt from "markdown-it";
import { parseFragment } from "parse5";
import { msg } from "./locale";
import { literals } from "./links";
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
// Parse the entire document so that list indentation, lazy blockquotes,
// thematic breaks and fence boundaries have their CommonMark meaning.
// No HTML is rendered. Only actual link tokens can assert an identity.
const maxNesting = 100;
// Keep every definition, including later definitions shadowed by the
// first label. None of them can grant authority to an inline link.
const markdown = new MarkdownIt("commonmark", { maxNesting }).disable(
  "strip_references",
);
const qualified =
  /^zotero:\/\/select\/(library|groups\/\d+)\/items\/([A-Z0-9]{8})$/;
// In the pinned parser, link_open is emitted while the label is being
// parsed. Keep its original bounds. A resolved reference or a normalized
// destination must never supply an item ID absent from the source.
markdown.inline.State = class extends markdown.inline.State {
  override push(type: string, tag: string, nesting: -1 | 0 | 1) {
    const token = super.push(type, tag, nesting);
    if (type === "link_open")
      token.meta = { start: this.pos, end: this.posMax };
    return token;
  }
};

// The block parser resolves each definition's destination before
// discarding duplicate labels. Retain that URL on its own definition
// token, even for unused references. Only the current block parse
// records destinations. It leaves the shared parser untouched.
markdown.block.State = class extends markdown.block.State {
  private destination?: string;
  constructor(...args: ConstructorParameters<typeof MarkdownIt.StateBlock>) {
    super(...args);
    const parser = this.md;
    this.md = Object.create(parser);
    this.md.normalizeLink = (url) => {
      this.destination = url;
      return parser.normalizeLink(url);
    };
  }
  override push(type: string, tag: string, nesting: -1 | 0 | 1) {
    const token = super.push(type, tag, nesting);
    if (type === "reference_definition") {
      if (this.destination === undefined)
        throw new ExportPaused(
          msg("Check Open in Zotero, library and citation key."),
        );
      token.content = this.destination;
      this.destination = undefined;
    }
    return token;
  }
};

// Decoding is only for detecting potential duplicates, never selection.
function conflictURI(uri: string) {
  try {
    uri = decodeURIComponent(uri);
  } catch {
    // A malformed escape elsewhere must not hide an encoded ASCII prefix.
    uri = uri.replace(/%([0-7][0-9a-f])/gi, (_, byte) =>
      String.fromCharCode(parseInt(byte, 16)),
    );
  }
  return uri.trim().replace(/[\t\r\n]/g, "");
}

type Label = { text: string; targets: string[] };

// Parse inert fragments only. Keep a label with its own anchor and never
// look for evidence in comments, executable markup or code examples.
function anchorTargets(source: string, labels: Label[]) {
  const targets: string[] = [];
  if (!/<a[\s/>]/i.test(source)) return targets;
  const root = parseFragment(source, { sourceCodeLocationInfo: true });
  const stack: { node: typeof root; urls?: string[] }[] = [{ node: root }];
  while (stack.length) {
    const current = stack.pop()!;
    const { node } = current;
    let urls = current.urls;
    if (["pre", "code", "script", "style", "template"].includes(node.nodeName))
      continue;
    if (node.nodeName === "a") {
      const href = node.attrs?.find((a) => a.name === "href")?.value;
      const range = node.sourceCodeLocation?.attrs?.href;
      urls = [];
      if (href) {
        urls.push(href);
        if (range) {
          const attr = source.slice(range.startOffset, range.endOffset);
          const literal = attr
            .slice(attr.indexOf("=") + 1)
            .trim()
            .replace(/^(["'])([\s\S]*)\1$/, "$2");
          if (literal !== href) urls.push(literal);
        }
        targets.push(...urls);
      }
    }
    if (node.nodeName === "#text" && node.value && urls?.length)
      labels.push({ text: node.value, targets: urls });
    for (const child of node.childNodes || [])
      stack.push({ node: child, urls });
  }
  return targets;
}

function inspect(body: string, includeQuotes: boolean) {
  const parts: string[] = [],
    links: string[] = [],
    anchors: string[] = [],
    labelled: Label[] = [],
    destinations: string[] = [],
    readable: string[] = [];
  let quotes = 0,
    header = true;
  // Only plain text and literal bare inline hrefs are eligible for
  // positive MarkDB matching. All actual destinations can veto a match.
  const destination = (href: string, direct = false) => {
    if (!header || !href) return;
    destinations.push(href);
    const decoded = conflictURI(href);
    if (/^zotero:\/\/select\//i.test(decoded) && (!direct || decoded !== href))
      anchors.push(decoded);
    else if (direct) readable.push(href);
  };
  for (const block of markdown.parse(body, {})) {
    // At the parser's depth limit descendants may be missing. Never turn
    // a partial parse into a filename fallback or a missing-file result.
    if (block.level >= maxNesting - 1)
      throw new ExportPaused(
        msg("Check Open in Zotero, library and citation key."),
      );
    if (block.type === "blockquote_open") quotes++;
    if (block.type === "blockquote_close") quotes--;
    if (block.type === "reference_definition") destination(block.content);
    if (header && block.type === "html_block")
      for (const href of anchorTargets(block.content, labelled))
        destination(href);
    if (block.type !== "inline" || (!includeQuotes && quotes)) continue;
    const tokens = block.children || [];
    let href = "",
      inLabel = false,
      htmlTargets: string[] | undefined,
      code = 0;
    for (const [i, t] of tokens.entries()) {
      if (t.level >= maxNesting - 1)
        throw new ExportPaused(
          msg("Check Open in Zotero, library and citation key."),
        );
      if (t.type === "html_inline") {
        if (/^<(?:pre|code)\b/i.test(t.content)) code++;
        else if (/^<\/(?:pre|code)\b/i.test(t.content) && code) code--;
        else if (header && !code) {
          if (/^<a[\s/>]/i.test(t.content)) {
            htmlTargets = anchorTargets(t.content, labelled);
            for (const target of htmlTargets) destination(target);
          }
          if (/^<\/a\s*>/i.test(t.content)) htmlTargets = undefined;
        }
        parts.push("\0");
      } else if (code) continue;
      else if (t.type === "text") {
        if (header) {
          const marker = t.content.search(/%% begin .+? %%/i);
          const text = marker < 0 ? t.content : t.content.slice(0, marker);
          const targets = inLabel ? [href] : htmlTargets;
          if (targets) labelled.push({ text, targets });
          else readable.push(text);
          if (marker >= 0) header = false;
        }
        parts.push(t.content);
      } else if (t.type === "link_open") {
        href = String(t.attrGet("href") || "");
        const start = t.meta?.start,
          end = t.meta?.end;
        const direct =
          !htmlTargets &&
          typeof start === "number" &&
          typeof end === "number" &&
          block.content[start - 1] === "[" &&
          block.content.startsWith("](" + href + ")", end);
        inLabel = true;
        destination(href, direct);
        const id = direct && qualified.exec(href);
        const label = tokens[i + 1];
        if (
          header &&
          id &&
          label?.type === "text" &&
          /^open in zotero$/i.test(label.content) &&
          block.content.slice(start, end) === label.content &&
          tokens[i + 2]?.type === "link_close"
        )
          links.push(id[1] + "/" + id[2]);
        // This projection detects conflicts. Never run item patterns on it.
        parts.push("[");
      } else if (t.type === "link_close") {
        inLabel = false;
        parts.push("](" + href + ")");
      } else if (t.type === "image") {
        destination(String(t.attrGet("src") || ""));
        parts.push("\0" + (t.attrGet("src") || "") + "\0");
      } else parts.push("\0");
    }
    parts.push("\n");
  }
  return {
    visible: parts.join(""),
    links,
    anchors,
    destinations,
    labelled,
    readable: readable.join("\0"),
  };
}
export function prose(body: string, includeQuotes = true) {
  return inspect(body, includeQuotes).visible;
}
// Run the configured expression on the original Markdown, including
// heading and emphasis syntax. Trace only the captured key through a
// second parse to prove it was in readable header text or a literal URL.
// Replacing the trace labels must reproduce the first parse exactly.
function itemKeys(
  body: string,
  pattern: RegExp,
  readable: string,
  destinations: string[],
  destinationKeys: Set<string>,
) {
  // Check the URL itself and patterns that include Markdown delimiters
  // (including the default closing parenthesis). These synthetic views
  // are never passed to the positive matcher.
  for (const href of destinations) {
    for (const value of new Set([
      href,
      // URL parsing removes embedded formatting whitespace before it
      // interprets escapes. Keep %20 intact for configured patterns.
      href.trim().replace(/[\t\r\n]/g, ""),
      conflictURI(href),
      markdown.normalizeLink(href),
    ])) {
      for (const view of [value, "](" + value + ")"])
        for (const hit of view.matchAll(pattern))
          if (hit[1]) destinationKeys.add(hit[1]);
    }
  }

  let prefix = "ZoteroKey";
  while (
    body.includes(prefix) ||
    readable.includes(prefix) ||
    destinations.some((href) => href.includes(prefix))
  )
    prefix += prefix;
  // CommonMark treats a vault wikilink as text. Its alias is a label,
  // just like the display text inside a Markdown or HTML link.
  const aliases = literals(body).filter((link) => link.raw.includes("|"));
  let alias = 0;
  const captures: string[] = [];
  let end = 0,
    source = "";
  for (const hit of body.matchAll(
    new RegExp(pattern.source, pattern.flags + "d"),
  )) {
    const range = hit.indices?.[1];
    if (!range || !hit[1] || range[0] < end)
      throw new ExportPaused(
        msg("Check Open in Zotero, library and citation key."),
      );
    while (
      aliases[alias] &&
      aliases[alias].start + aliases[alias].raw.length <= range[0]
    )
      alias++;
    const current = aliases[alias];
    if (
      current &&
      range[0] > current.start + current.raw.indexOf("|") &&
      range[1] <= current.start + current.raw.length
    )
      continue;
    source += body.slice(end, range[0]) + prefix + captures.length + "Z";
    captures.push(hit[1]);
    end = range[1];
  }
  if (!captures.length) return [];
  const traced = inspect(source + body.slice(end), true);
  const marker = new RegExp(prefix + "(\\d+)Z", "g");
  // A source expression may include arbitrary surrounding syntax.
  // Its captured key must not disappear along with the non-bare URL.
  for (const href of traced.destinations)
    for (const m of href.matchAll(marker))
      destinationKeys.add(captures[Number(m[1])]);
  // A capture in a label (including one repeated by a backreference)
  // can veto fallback only when that very link corroborates the key.
  // Labels are never part of the positive readable projection.
  for (const { text, targets } of traced.labelled) {
    for (const m of text.matchAll(marker)) {
      const key = captures[Number(m[1])];
      if (
        key &&
        targets.some((url) =>
          [url, conflictURI(url)].some((value) =>
            value.toUpperCase().includes(key.toUpperCase()),
          ),
        )
      )
        destinationKeys.add(key.toUpperCase());
    }
  }
  const keys: string[] = [];
  const restored = traced.readable.replace(marker, (_, index) => {
    keys.push(captures[Number(index)]);
    return captures[Number(index)];
  });
  if (restored !== readable)
    throw new ExportPaused(
      msg("Check Open in Zotero, library and citation key."),
    );
  return keys;
}
// Account and group numbers are different namespaces. Compare canonical
// decimal text, including IDs larger than a JavaScript safe integer.
export function positiveID(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
    return String(value);
  if (typeof value === "string" && /^[1-9][0-9]*$/.test(value)) return value;
}
export function currentAccount(z: any) {
  try {
    return positiveID(z.Users?.getCurrentUserID?.());
  } catch {
    return undefined;
  }
}
type WebOwner = {
  kind: "users" | "groups" | "unknown";
  id: string;
  key: string;
};
function webOwners(sources: string[]) {
  const evidence = new Map<string, WebOwner>();
  // Retain the namespace, exact decimal spelling and entire key. A
  // configured lookalike URL can block a match but cannot prove one.
  const pattern =
    /(?:\bhttps?:|(?<!:))\/\/([^/\s?#\0]+)\/(users|groups)\/([^?#\s\0]*?)\/items\/([^/?#\s\0]+)/gi;
  for (const source of sources) {
    for (const value of new Set([source, conflictURI(source)])) {
      for (const [, host, scope, id, key] of value.matchAll(pattern)) {
        const kind =
          /^(?:(?:www|api)\.)?zotero\.org(?::443|:80)?$/i.test(host) &&
          (scope === "users" || scope === "groups")
            ? scope
            : "unknown";
        evidence.set(JSON.stringify([kind, id, key]), { kind, id, key });
      }
    }
  }
  return [...evidence.values()];
}
export function record(c: Config, path: string, text: string) {
  const rel = path.slice(c.root.length + 1, -3),
    name = rel.split("/").pop()!,
    match = c.filter.exec(name + ".md");
  const document = text.replace(/^\uFEFF/, "");
  const { props, body, invalid } = metadata(document);
  // These are conflict signals only. Never promote YAML examples, item
  // fields or select URLs to a positive MarkDB or Markdown identity.
  const properties = Object.values(props).flatMap(list);
  const yamlKeys = new Set<string>();
  if (c.strategy === "zotitemkey") {
    const front = document.slice(0, document.length - body.length);
    for (const hit of front.matchAll(c.zot))
      if (hit[1] && (invalid || properties.includes(hit[1])))
        yamlKeys.add(hit[1]);
    // Quoting a scalar must not conceal a conflict. Parsed values are
    // used only to refuse a match, never to authorize one.
    for (const [field, raw] of Object.entries(props))
      for (const value of list(raw))
        for (const hit of (field + ": " + value).matchAll(c.zot))
          if (hit[1] === value && value) yamlKeys.add(value);
  }
  const fields = [...new Set([c.keyword, "citekey"])]
    .filter((k) => Object.hasOwn(props, k))
    .map((k) => props[k]);
  const values = [...new Set(fields.flatMap(list))];
  const ambiguousKey =
    invalid ||
    yamlKeys.size > 0 ||
    values.length > 1 ||
    fields.some((v) => typeof v !== "string" || !v || v !== v.trim());
  const explicit = ambiguousKey ? "" : values[0] || "";
  const filename = match ? match[1] || name.replace(/^@/, "") : "";
  const inferred = c.strategy === "citekeyregexp" ? filename : "";
  const keys = [...new Set([...values, inferred].filter(Boolean))];
  const { visible, links, anchors, readable, destinations } = inspect(
    body,
    true,
  );
  for (const value of properties) {
    const decoded = conflictURI(value);
    if (/^zotero:\/\/select\//i.test(decoded)) anchors.push(decoded);
  }
  const labels = visible.match(/\[open\s+in\s+zotero\]/gi) || [];
  const header = visible.split(/%% begin .+? %%/i, 1)[0];
  const destinationKeys = new Set<string>();
  const legacy =
    c.strategy === "zotitemkey"
      ? itemKeys(body, c.zot, readable, destinations, destinationKeys)
      : [];
  // Preserve web ownership separately. Removing a duplicate key below
  // must not erase a conflicting or unproved account for that key.
  const owners =
    c.strategy === "zotitemkey"
      ? webOwners([
          ...destinations,
          readable,
          ...properties.filter((value) =>
            /^(?:https?:)?\/\//i.test(value.trim()),
          ),
        ])
      : [];
  for (const owner of owners) destinationKeys.add(owner.key);
  // A literal match can corroborate a URL. An unresolved destination
  // alone blocks citation fallback and a competing target elsewhere.
  for (const key of legacy) destinationKeys.delete(key);
  for (const link of links) destinationKeys.delete(link.split("/").pop()!);
  const references = Array.from(
    [header, ...anchors]
      .join("\n")
      .matchAll(
        /zotero:\/\/select\/(library|groups\/\d+)\/items\/([A-Z0-9]{8})/gi,
      ),
    (m) => m[1].toLowerCase() + "/" + m[2].toUpperCase(),
  );
  const uriCount = header.match(/zotero:\/\/select\//gi)?.length || 0;
  const ambiguousURI =
    !!anchors.length ||
    (labels.length
      ? uriCount !== links.length ||
        references.some((ref) => !links.includes(ref))
      : !!uriCount &&
        (uriCount !== 1 ||
          legacy.length !== 1 ||
          references.length !== 1 ||
          references[0] !== "library/" + legacy[0]));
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
        !!(
          references.length ||
          yamlKeys.size ||
          destinationKeys.size ||
          values.length ||
          legacy.length
        )),
    explicit,
    yamlKeys,
    owners,
    destinationKeys,
    filename,
    ambiguousKey: ambiguousKey || destinationKeys.size > 0,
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
// A known safety stop can be resolved by reviewing the note or its match.
export class ExportPaused extends Error {}
export class NoMatch extends ExportPaused {}
export function choose(
  entries: Entry[],
  identity: string,
  cite: string,
  account: () => string | undefined = () => undefined,
) {
  entries = entries.filter((e) => e.eligible);
  // A visible but malformed reference to this item is evidence of a
  // possible duplicate, even if its filename cannot supply a citation key.
  const itemKey = identity.split("/").pop()!;
  if (
    entries.some(
      (e) =>
        e.yamlKeys.has(itemKey) ||
        e.destinationKeys.has(itemKey) ||
        (e.references.includes(identity) && e.ambiguousURI),
    )
  )
    throw new ExportPaused(
      msg("Check Open in Zotero, library and citation key."),
    );
  const exact = entries.filter((e) => e.links.includes(identity));
  // Even when filename matching is disabled, a conflicting named note
  // is not a missing note. Never turn this hint into positive evidence.
  if (
    !exact.length &&
    cite &&
    entries.some(
      (e) =>
        (e.ambiguousURI || e.ambiguousKey) &&
        e.filename.toLowerCase() === cite.toLowerCase(),
    )
  )
    throw new ExportPaused(
      msg("Check Open in Zotero, library and citation key."),
    );
  // A second source match can appear during confirmation. It cannot
  // displace a qualified link or silently become another export target.
  const candidates = exact.length
    ? entries.filter(
        (e) =>
          e.links.includes(identity) ||
          (!e.links.length && e.legacy.includes(itemKey)),
      )
    : entries.filter(
        (e) =>
          e.legacy.includes(itemKey) ||
          (cite && e.keys.some((k) => k.toLowerCase() === cite.toLowerCase())),
      );
  if (!candidates.length)
    throw new NoMatch(msg("No match. Check Open in Zotero and MarkDB."));
  if (candidates.length > 1)
    throw new ExportPaused(msg("Multiple matches. Check for duplicates."));
  const e = candidates[0];
  for (const { kind, id, key } of e.owners) {
    const agrees =
      kind === "users"
        ? identity === "library/" + key && account() === id
        : kind === "groups" && identity === "groups/" + id + "/" + key;
    if (!positiveID(id) || !agrees)
      throw new ExportPaused(
        msg("Check Open in Zotero, library and citation key."),
      );
  }
  if (
    e.ambiguousKey ||
    (e.explicit && cite && e.explicit.toLowerCase() !== cite.toLowerCase()) ||
    (exact.length && e.legacy.some((key) => key !== itemKey)) ||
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
    throw new ExportPaused(
      msg("Check Open in Zotero, library and citation key."),
    );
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
      account = () => currentAccount(z),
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
        account,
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
