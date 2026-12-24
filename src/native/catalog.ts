import { decodeHTMLAttribute } from "entities/decode";
import MarkdownIt, { type Token } from "markdown-it";
import { msg } from "./locale";
import { metadata, settings } from "../core/locator";
type Config = ReturnType<typeof settings> & { personalID?: string };
// A local library ID or a local user key cannot prove a numeric web owner.
// Keep this transient binding in the effective options checked by queued
// jobs and by the exporter at both validation boundaries.
export function config(z: any, strict = false): Config {
  const c = settings((k) => z.Prefs.get(k), strict);
  if (c.strategy === "zotitemkey") {
    try {
      const id = z.Users?.getCurrentUserID?.();
      if (
        (typeof id === "string" || Number.isSafeInteger(id)) &&
        /^[1-9]\d*$/.test(String(id))
      )
        return { ...c, personalID: String(id) };
    } catch {
      // An unavailable account leaves numeric claims unverified.
    }
  }
  return c;
}
// RegExp objects have no enumerable source or flags.
export function optionsKey(c: Config) {
  return JSON.stringify({ ...c, filter: String(c.filter), zot: String(c.zot) });
}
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
// Parse the full body. A blank line, lazy continuation or later closing
// delimiter can change the meaning of a line in the metadata. CommonMark's
// HTML rules consume raw examples as tokens. Never render the document.
const maxNesting = 100;
const markdown = new MarkdownIt("commonmark", { maxNesting }).disable(
  "strip_references",
);
const qualified =
  /^zotero:\/\/select\/(library|groups\/\d+)\/items\/([A-Z0-9]{8})$/;
const boundary = /%% begin .+? %%/i;

// markdown-it stores only the first destination for each normalized label.
// Observe its destination helper on a per-parse instance. During block parsing
// the next token index identifies the definition, even inside lists or quotes.
// Ignore speculative parses and inline links by consuming only definition tokens.
function parseHeader(body: string, pattern?: RegExp) {
  const definitions = new Map<number, string[]>();
  if (!pattern) return { blocks: markdown.parse(body, {}), definitions };
  const parser: typeof markdown = Object.create(markdown);
  const state = new markdown.core.State(body, parser, {});
  parser.helpers = {
    ...markdown.helpers,
    parseLinkDestination(source, start, end) {
      const result = markdown.helpers.parseLinkDestination(source, start, end);
      if (result.ok && source === state.src) {
        const raw = source.slice(start, result.pos);
        definitions.set(state.tokens.length, [
          raw.startsWith("<") ? raw.slice(1, -1) : raw,
          result.str,
        ]);
      }
      return result;
    },
  };
  markdown.core.process(state);
  return { blocks: state.tokens, definitions };
}

// Decode only for conflict detection. A malformed escape elsewhere must
// not suppress an encoded ASCII separator or key.
function decodedURI(s: string) {
  return s.replace(/%([0-7][a-f\d])/gi, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}
function webOwner(url: string) {
  const item =
    /^https?:\/\/(?:www\.)?zotero\.org\/(groups\/\d+|users\/\d+)\/items\/([A-Z0-9]{8})\/?(?:[?#].*)?$/i.exec(
      url,
    );
  if (item) return item[1] + "/" + item[2].toUpperCase();
}

// HTML tokens can contain a whole block. Tokenize tags before decoding
// attributes so a quoted '>', a comment or an example cannot hide a sibling.
const htmlTags =
  /<!--[\s\S]*?(?:-->|$)|<\/?[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
const attributes =
  /[^\s"'<>\/=]+(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
const inactiveHTML =
  /<!--[\s\S]*?(?:-->|$)|<(pre|script|style|textarea|code)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const exampleTag = /^<(\/?)(?:pre|code|script|style|textarea)\b/i;
function inspect(body: string, pattern?: RegExp) {
  const evidence: { key: string; owner?: string; inline: boolean }[] = [];
  const web = new Set<string>();
  const links: string[] = [],
    parts: string[] = [];
  const conflicts: string[] = [];
  let header = true;
  // Every occurrence is independent, including duplicate labels and
  // captures exposed only by decoding. These observations never grant access.
  function destination(
    raw: string,
    decoded: string,
    source?: string,
    inline = false,
  ) {
    // Strip URL whitespace before decoding percent escapes. A configured
    // expression may require the original %20 in a wrapped HTML query.
    const compact = decoded.trim().replace(/[\t\r\n]/g, "");
    const url = decodedURI(compact);
    const select = qualified.exec(url);
    const owner = select ? select[1] + "/" + select[2] : webOwner(url);
    if (owner && !select) web.add(owner);
    if (!inline || decoded !== url) conflicts.push(url);
    if (!pattern) return;
    const forms = new Set([
      raw,
      decoded,
      compact,
      url,
      markdown.normalizeLink(decoded),
    ]);
    // Some expressions include a closing Markdown delimiter. Test the
    // same isolated destinations, even when another header match was greedy.
    for (const form of [...forms]) forms.add("](" + form + ")");
    if (source) {
      forms.add(source);
      forms.add(markdown.utils.unescapeAll(source));
    }
    for (const form of forms)
      for (const m of form.matchAll(pattern))
        evidence.push({ key: (m[1] || "").toUpperCase(), owner, inline });
  }
  function checkHTML(source: string) {
    if (!header) return;
    let depth = 0;
    const active = source.replace(inactiveHTML, "\0");
    conflicts.push(decodedURI(markdown.utils.unescapeAll(active)));
    for (const [tag] of source.matchAll(htmlTags)) {
      if (tag.startsWith("<!--")) continue;
      const example = exampleTag.exec(tag);
      if (example) depth = Math.max(0, depth + (example[1] ? -1 : 1));
      if (depth || !/^<a[\s/]/i.test(tag)) continue;
      for (const [attr, double, single, bare] of tag
        .slice(2)
        .matchAll(attributes)) {
        if (!/^href\s*=/i.test(attr)) continue;
        const raw = double ?? single ?? bare ?? "";
        destination(raw, decodeHTMLAttribute(raw), tag);
      }
    }
  }
  function checkDepth(level: number) {
    // The parser may silently drop descendants at its nesting limit.
    if (level >= maxNesting - 1)
      throw new ExportPaused(
        msg("Check Open in Zotero, library and citation key."),
      );
  }
  const { blocks, definitions } = parseHeader(body, pattern);
  let lines: string[] | undefined;
  for (const [index, block] of blocks.entries()) {
    checkDepth(block.level);
    // CommonMark resolves a label to its first definition. Every definition
    // still carries independent conflict evidence, even if never used.
    if (header && block.type === "reference_definition" && block.map) {
      lines ??= body.split(/\r\n?|\n/);
      const source = lines.slice(...block.map).join("\n");
      conflicts.push(decodedURI(markdown.utils.unescapeAll(source)));
      if (pattern) {
        const forms = definitions.get(index);
        if (!forms)
          throw new ExportPaused(
            msg("Check Open in Zotero, library and citation key."),
          );
        destination(forms[0], forms[1], source);
      }
    }
    if (block.type === "html_block") checkHTML(block.content);
    if (block.type !== "inline") continue;
    const tokens = block.children || [];
    let href = "",
      code = 0;
    for (const [i, t] of tokens.entries()) {
      checkDepth(t.level);
      if (t.type === "html_inline") {
        if (/^<(?:pre|code|script|style|textarea)\b/i.test(t.content)) code++;
        if (/^<\/(?:pre|code|script|style|textarea)\b/i.test(t.content) && code)
          code--;
        if (!code) checkHTML(t.content);
        parts.push("\0");
      } else if (code) continue;
      else if (t.type === "text") {
        if (boundary.test(t.content)) header = false;
        parts.push(t.content);
      } else if (t.type === "link_open") {
        href = String(t.attrGet("href") || "");
        if (header) destination(href, href, undefined, true);
        const id = qualified.exec(href);
        const label = tokens[i + 1];
        // Require the supported literal inline syntax as well as the
        // parsed destination. References and aliases cannot grant access.
        if (
          header &&
          id &&
          !t.meta?.label &&
          !t.attrGet("title") &&
          label?.type === "text" &&
          /^open in zotero$/i.test(label.content) &&
          tokens[i + 2]?.type === "link_close" &&
          block.content.includes("[" + label.content + "](" + href + ")")
        )
          links.push(id[1] + "/" + id[2]);
        parts.push("[");
      } else if (t.type === "link_close") parts.push("](" + href + ")");
      else if (t.type === "image")
        parts.push("\0" + (t.attrGet("src") || "") + "\0");
      else parts.push("\0");
    }
    if (code) checkHTML(block.content);
    parts.push("\n");
  }
  // This projection may veto a match, never supply a configured key.
  // Separators prevent joining fragments across discarded examples.
  return {
    links,
    visible: parts.join(""),
    conflicts,
    blocks,
    evidence,
    web,
  };
}
// The same Markdown projection excludes YAML, code and HTML examples
// when validating the template and the note's protection boundaries.
export function visibleBody(text: string) {
  const { body, invalid } = metadata(text);
  if (invalid && body === text.replace(/^\uFEFF/, "")) return "";
  return inspect(body).visible;
}
// Raw destinations may veto a decision, never supply a qualified match.
function destinations(text: string) {
  return Array.from(
    text.matchAll(
      /zotero:\/\/select\/(library|groups\/\d+)\/items\/([A-Z0-9]{8})/gi,
    ),
    (m) => m[1].toLowerCase() + "/" + m[2].toUpperCase(),
  );
}
// Inline tokens have no source offsets. Accept plain text beside links only
// when the entire block can be matched literally, in order, without guessing
// where a repeated label, normalized URL or unresolved reference came from.
function plainBesideLinks(
  tokens: Token[],
  raw: string,
  from: number,
  to: number,
) {
  let offset = 0;
  let found = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    let part: string;
    if (t.type === "text") {
      part = t.content;
      if (/[\[\]\\`<>]|%%|\$\$|:\/\//.test(part)) return false;
      if (offset <= from && to <= offset + part.length) found = true;
    } else if (t.type === "link_open" && !t.meta?.label) {
      const href = t.attrGet("href");
      const label = tokens[i + 1];
      if (
        typeof href !== "string" ||
        !href ||
        /zotero:|zotero\.org/i.test(decodedURI(href)) ||
        label?.type !== "text" ||
        tokens[i + 2]?.type !== "link_close"
      )
        return false;
      part = "[" + label.content + "](" + href + ")";
      i += 2;
    } else return false;
    if (!raw.startsWith(part, offset)) return false;
    offset += part.length;
  }
  return found && offset === raw.trimEnd().length;
}

// A completed callout marker and a later wikilink are independent.
// Keep escaped or incomplete labels and possible destinations ambiguous.
function balancedBrackets(before: string) {
  if (before.includes("\\") || before.includes("](")) return false;
  let depth = 0;
  for (const c of before) {
    if (c === "[") depth++;
    else if (c === "]") {
      if (!depth) return false;
      depth--;
    }
  }
  return depth === 0;
}

// Evaluate MarkDB against the literal header. Token maps identify which
// source lines belong to prose without losing heading or emphasis markup.
// Normalized text can expose conflicts but cannot introduce a new key.
function itemKeys(
  pattern: RegExp,
  text: string,
  body: string,
  blocks: Token[],
  visible: string,
  ranges: ReturnType<typeof metadata>["ranges"],
) {
  const legacy: string[] = [],
    uncertain: string[] = [];
  const start = text.length - body.length;
  const lines = [start];
  for (const m of body.matchAll(/\r\n?|\n/g))
    lines.push(start + m.index + m[0].length);
  lines.push(text.length);
  const spans = blocks.filter(
    (t) =>
      t.map && ["inline", "fence", "code_block", "html_block"].includes(t.type),
  );
  let i = 0;
  const source = text.split(boundary, 1)[0];
  // CommonMark cannot establish whether these Obsidian examples end
  // before a later block. Exclude valid leading YAML from this check.
  const delimiter = body.search(/%%|\$/);
  const indexed = pattern.hasIndices
    ? pattern
    : new RegExp(pattern.source, pattern.flags + "d");
  for (const m of source.matchAll(indexed)) {
    if (m.index < start) {
      const capture = m.indices?.[1];
      const at = capture?.[0] ?? m.index;
      const field = ranges?.find((r) => r.start <= at && at < r.end);
      if (!field) {
        if (!ranges || m.index + m[0].length > start)
          uncertain.push(m[1] || "");
        continue;
      }
      if (displayField(field.name)) continue;
      if (
        capture &&
        m[1] &&
        field.scalar === m[1] &&
        capture[0] >= field.valueStart &&
        capture[1] <= field.end &&
        m.index + m[0].length <= field.end
      )
        legacy.push(m[1]);
      else uncertain.push(m[1] || "");
      continue;
    }
    if (!m[1]) {
      uncertain.push("");
      continue;
    }
    while (i < spans.length && lines[spans[i].map![1]] <= m.index) i++;
    const block = spans[i];
    // A lookaround may capture a key from a different block.
    const capture = m.indices?.[1];
    if (
      !capture ||
      !block ||
      capture[0] < lines[block.map![0]] ||
      capture[1] > lines[block.map![1]] ||
      m.index < lines[block.map![0]] ||
      m.index + m[0].length > lines[block.map![1]]
    ) {
      uncertain.push(m[1]);
      continue;
    }
    // A comment or HTML code sample cannot contribute configured text.
    // Only ignore a match when its capture is inside the inactive span.
    const raw = source.slice(lines[block.map![0]], lines[block.map![1]]);
    const at = capture[0] - lines[block.map![0]];
    if (
      (block.type === "html_block" ||
        block.children?.some((t) => t.type === "html_inline")) &&
      [...raw.matchAll(inactiveHTML)].some(
        (m) => m.index <= at && at < m.index + m[0].length,
      )
    )
      continue;
    if (block.type === "html_block") uncertain.push(m[1]);
    if (block.type !== "inline") continue;
    const tokens = block.children || [];
    // There are no inline source offsets. Mixed examples cannot grant
    // access, and a possible real key next to one must still veto fallback.
    if (
      tokens.some((t) =>
        ["code_inline", "html_inline", "image"].includes(t.type),
      )
    ) {
      if (
        !tokens.some(
          (t) => t.type === "code_inline" && t.content.includes(m[0]),
        ) ||
        tokens.some((t) => t.type === "text" && t.content.includes(m[1]))
      )
        uncertain.push(m[1]);
      continue;
    }
    if (delimiter >= 0 && start + delimiter < capture[1]) {
      uncertain.push(m[1]);
      continue;
    }
    // Link text, titles and arbitrary URLs cannot identify a file. Keep
    // the original capture as a veto even for a backreference into the URL.
    const before = source.slice(lines[block.map![0]], capture[0]);
    const linked = tokens.filter((t) => t.type === "link_open");
    const url = /((?:https?|zotero):\/\/[^\s<>]*)$/i.exec(before);
    const bracketed =
      before.includes("[") &&
      raw.slice(at).includes("]") &&
      (!balancedBrackets(before) ||
        tokens.some((t) => t.type !== "text" && t.type !== "softbreak"));
    if (linked.length || url || bracketed || /\\[\[(*_]/.test(m[0])) {
      const literal = linked.some((t) => {
        const href = String(t.attrGet("href") || "");
        return (
          !t.meta?.label &&
          (qualified.test(href) || webOwner(href)) &&
          !!url &&
          /\]\(\s*<?$/.test(before.slice(0, url.index)) &&
          href === url[1] + m[1]
        );
      });
      const from = m.index - lines[block.map![0]];
      const plain =
        linked.length &&
        !url &&
        capture[0] >= m.index &&
        capture[1] <= m.index + m[0].length &&
        plainBesideLinks(tokens, raw, from, from + m[0].length);
      if (!literal && !plain) {
        uncertain.push(m[1]);
        continue;
      }
    }
    legacy.push(m[1]);
  }
  for (const m of visible.matchAll(pattern))
    if (m[1] && !legacy.includes(m[1])) uncertain.push(m[1]);
  return { legacy, uncertain };
}
function displayField(name: string) {
  return ["aliases", "alias", "title"].includes(name);
}
export function record(c: Config, path: string, text: string) {
  const rel = path.slice(c.root.length + 1, -3),
    name = rel.split("/").pop()!,
    match = c.filter.exec(name + ".md");
  const { props, body, invalid, ranges } = metadata(text);
  const declared = props[c.keyword] ?? props.citekey;
  const explicit = typeof declared === "string" ? declared : "";
  const inferred =
    match && c.strategy === "citekeyregexp"
      ? match[1] || name.replace(/^@/, "")
      : "";
  const keys = [...new Set([...list(declared), inferred].filter(Boolean))];
  // Plain notes without possible metadata need no Markdown tokenization.
  const { links, visible, conflicts, blocks, evidence, web } =
    c.strategy === "zotitemkey" || /\[|&|%%|zotero:/i.test(body)
      ? inspect(body, c.strategy === "zotitemkey" ? c.zot : undefined)
      : {
          links: [],
          visible: "",
          conflicts: [],
          blocks: [],
          evidence: [],
          web: new Set<string>(),
        };
  const labels = visible.match(/\[open\s+in\s+zotero\]/gi) || [];
  const header = visible.split(boundary, 1)[0];
  const items =
    c.strategy === "zotitemkey"
      ? itemKeys(c.zot, text, body, blocks, header, ranges)
      : { legacy: [], uncertain: [] };
  // A pattern may also match the qualified link itself. It cannot
  // downgrade that link to a library-independent key. A contradictory
  // capture must veto both the linked owner and the captured owner.
  const legacy = links.length ? [] : items.legacy;
  const uncertainKeys = links.length
    ? [...items.legacy, ...items.uncertain].filter(
        (key) => !links[0].endsWith("/" + key),
      )
    : items.uncertain;
  // Bare URLs and scalar metadata have no link token. Keep every
  // numeric owner, including escape forms, beside the configured captures.
  function bareOwners(value: string) {
    if (c.strategy !== "zotitemkey") return;
    const decoded = decodedURI(markdown.utils.unescapeAll(value));
    for (const [url] of decoded.matchAll(
      /https?:\/\/(?:www\.)?zotero\.org\/(?:users|groups)\/\d+\/items\/[A-Z0-9]{8}\b/gi,
    )) {
      const owner = webOwner(url)!;
      web.add(owner);
      for (const m of url.matchAll(c.zot))
        evidence.push({ key: (m[1] || "").toUpperCase(), owner, inline: true });
    }
  }
  bareOwners(header);
  const hidden =
    boundary.exec(text)?.[0] !== boundary.exec(visible)?.[0] ||
    (text.match(/%% begin .+? %%/gi) ?? []).some(
      (marker) => !visible.includes(marker),
    );
  // These sources may contradict an identity, never grant one. Display
  // metadata can quote arbitrary Markdown, including sample links.
  const pending = Object.entries(props)
    .filter(([name]) => !displayField(name))
    .map(([, value]) => value);
  const seen = new Set<object>();
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") bareOwners(value);
    if (
      typeof value === "string" &&
      /zotero:\/\/select\//i.test(decodedURI(value))
    ) {
      const id = qualified.exec(value);
      if (!id || !links.includes(id[1] + "/" + id[2]))
        conflicts.push(decodedURI(value));
    } else if (value && typeof value === "object" && !seen.has(value)) {
      seen.add(value);
      for (const child of Object.values(value)) pending.push(child);
    }
  }
  function scoped(path?: string) {
    if (c.personalID && path?.startsWith("users/" + c.personalID + "/"))
      return "library/" + path.split("/").pop();
    return path;
  }
  for (const claim of evidence) {
    const { key, inline } = claim;
    const owner = scoped(claim.owner);
    // Only a library-qualified agreement in this very file can discharge
    // a definition or HTML veto. A matching key alone is insufficient.
    if (owner && owner === links[0] && owner.endsWith("/" + key)) continue;
    if (
      inline &&
      owner === "library/" + key &&
      !links.length &&
      legacy.includes(key)
    )
      continue;
    uncertainKeys.push(key);
  }
  // A field may capture a displayed key and require it again in the URL
  // by backreference. A matching key in a foreign library still conflicts.
  for (const path of web) {
    const owner = scoped(path)!;
    const key = owner.split("/").pop()!;
    // A standalone configured key can only identify a personal item.
    // A web claim elsewhere in the header must agree on both owner and key,
    // even when the configured pattern did not capture the web URL.
    if (legacy.length === 1 && owner !== "library/" + legacy[0])
      uncertainKeys.push(legacy[0], key);
    if (
      owner !== links[0] &&
      (links.length || owner !== "library/" + key) &&
      (items.legacy.includes(key) ||
        items.uncertain.includes(key) ||
        evidence.some((claim) => claim.key === key))
    )
      uncertainKeys.push(key);
  }
  const veto = conflicts.filter((s) => /zotero:\/\/select\//i.test(s));
  const selections = header.match(/zotero:\/\/select\//gi) || [];
  // A literal MarkDB pattern may recognize a personal link with a custom
  // label. A key elsewhere cannot excuse a different selection destination.
  const personalLink =
    !links.length &&
    legacy.length === 1 &&
    selections.length === 1 &&
    destinations(header)[0] === "library/" + legacy[0];
  const ambiguousURI =
    !!invalid ||
    hidden ||
    !!veto.length ||
    !!uncertainKeys.length ||
    (selections.length !== links.length && !personalLink);
  // A plausible but unsupported identity in a differently named file must
  // prevent both a fallback to its sibling and NoMatch during creation.
  const uncertain =
    ambiguousURI || labels.length !== links.length
      ? destinations([hidden || invalid ? text : header, ...veto].join("\n"))
      : [];
  // A filename alone should not authorize the very item whose only
  // apparent link in that file was inside an example.
  const examples =
    links.length || legacy.length
      ? []
      : destinations(body.split(boundary, 1)[0]);
  const title = list(props.title)[0] || "";
  const aliases = list(props.aliases ?? props.alias);
  const paper =
    explicit ||
    (name.startsWith("@") ? name.slice(1) : links.length ? inferred : "");
  return {
    rel,
    name,
    path,
    eligible: !!match,
    ambiguousURI,
    uncertain,
    uncertainKeys: [...new Set(uncertainKeys.map((k) => k.toUpperCase()))],
    examples,
    ambiguousKey: declared !== undefined && typeof declared !== "string",
    keys,
    links,
    labels: labels.length,
    legacy,
    aliases,
    title,
    paper,
    search: [rel, ...Object.values(props).flatMap(list), paper]
      .join("\n")
      .toLowerCase(),
  };
}
export type Entry = ReturnType<typeof record>;
export type Reference = Pick<Entry, "path" | "rel" | "name">;
// A known safety stop can be resolved by reviewing the note or its match.
export class ExportPaused extends Error {}
export class NoMatch extends ExportPaused {}
export class PendingSave extends ExportPaused {}
export function choose(entries: Entry[], identity: string, cite: string) {
  entries = entries.filter((e) => e.eligible);
  const key = identity.split("/").pop()!;
  if (
    entries.some(
      (e) => e.uncertain.includes(identity) || e.uncertainKeys.includes(key),
    )
  )
    throw new ExportPaused(
      msg("Check Open in Zotero, library and citation key."),
    );
  const exact = entries.filter((e) => e.links.includes(identity));
  // A qualified link outranks a citation-only fallback, but another
  // explicit item key without a library may be a duplicate of this note.
  const candidates = exact.length
    ? [...exact, ...entries.filter((e) => e.legacy.includes(key))]
    : entries.filter(
        (e) =>
          e.legacy.includes(key) ||
          (cite && e.keys.some((k) => k.toLowerCase() === cite.toLowerCase())),
      );
  if (!candidates.length)
    throw new NoMatch(msg("No match. Check Open in Zotero and MarkDB."));
  if (candidates.length > 1)
    throw new ExportPaused(msg("Multiple matches. Check for duplicates."));
  const e = candidates[0];
  if (
    e.examples.includes(identity) ||
    e.ambiguousURI ||
    e.ambiguousKey ||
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
  ): Promise<{
    type: string;
    lastModified: number;
    size: number;
    creationTime?: number;
  }>;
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
      const paths = await io.getChildren(dir).catch(() => {
        throw Error(
          msg("Check the selected vault folder and read permissions."),
        );
      });
      const folders: string[] = [];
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
                (mode === "match" && !c.filter.test(base))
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
      (paper &&
        (counts.get(name.toLowerCase()) !== 1 ||
          !e.eligible ||
          name !== "@" + key))
    )
      continue;
    if (q && !e.search.includes(q)) continue;
    const alias =
      q &&
      aliases.find((a) => a.toLowerCase().includes(q) && !/[\[\]|\n]/.test(a));
    const target = paper
      ? "@" + key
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
