import type { settings } from "../core/locator";
import type { Reference } from "./catalog";

type Config = ReturnType<typeof settings>;
export type Wiki = { target: string; label: string };
export function escapedOpener(text: string, start: number) {
  let i = start;
  while (text[i - 1] === "\\") i--;
  return (start - i) % 2 === 1;
}

export function literals(text: string) {
  return Array.from(
    text.matchAll(
      /(?<![!\[])\[\[([^\[\]|#^\r\n]+)(?:\|([^\[\]|\r\n]+))?\]\](?!\])/g,
    ),
    (m) => ({
      start: m.index,
      raw: m[0],
      target: m[1],
      label: m[2] ?? m[1],
    }),
  ).filter((link) => !escapedOpener(text, link.start));
}

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

// Only consider local note names and Obsidian's open action. A URL, fragment,
// attachment path or protocol-relative address belongs to the native editor.
export function localLink(href: string) {
  if (/^obsidian:\/\/open\?/i.test(href)) return true;
  if (!href || /^(?:[\w+.-]+:|\/|www\.)|[\\?#\r\n]/i.test(href)) return false;
  return !/\.[a-z]{2,10}(?:\/|$)/i.test(href.replace(/\.md$/i, ""));
}

export function resolveNote(entries: Reference[], target: string) {
  if (!target.trim() || /[\[\]|#^\r\n]/.test(target)) return;
  const path = target.includes("/");
  const matches = entries.filter(
    (e) => (path ? e.rel : e.name).toLowerCase() === target.toLowerCase(),
  );
  if (matches.length === 1) return matches[0];
}

export function nativeTarget(href: string, label: string, c: Config) {
  if (!localLink(href) || !label || /[\[\]|\r\n]/.test(label)) return;
  let target: string;
  if (/^obsidian:/i.test(href)) {
    const params = new Map<string, string>();
    for (const field of href.slice(href.indexOf("?") + 1).split("&")) {
      const i = field.indexOf("=");
      if (i <= 0 || params.has(field.slice(0, i))) return;
      params.set(
        field.slice(0, i),
        decode(field.slice(i + 1).replace(/\+/g, " ")),
      );
    }
    if (params.has("vault") && params.get("vault") !== c.vault) return;
    const path = params.get("path");
    if (path) {
      if (!path.startsWith(c.root + "/") || params.has("file")) return;
      target = path.slice(c.root.length + 1);
    } else target = params.get("file") || "";
  } else target = decode(href);
  target = target.replace(/^\.\//, "").replace(/\.md$/i, "");
  if (target.trim() && !/[\[\]|#^\r\n]/.test(target)) return target;
}

export function nativeLink(
  href: string,
  label: string,
  c: Config,
  entries: Reference[],
) {
  const target = nativeTarget(href, label, c);
  if (!target) return;
  const entry = resolveNote(entries, target);
  if (!entry) return;
  return {
    target: target.includes("/") ? entry.rel : entry.name,
    label,
    entry,
  };
}

export function wikiText({ target, label }: Wiki) {
  return "[[" + target + (target === label ? "" : "|" + label) + "]]";
}
