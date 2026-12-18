import { parse } from "yaml";
import { finish, importPattern, retained } from "./persist";

export const configFile =
  ".obsidian/plugins/obsidian-zotero-desktop-connector/data.json";
export type ExportFormat = {
  templatePath?: unknown;
  outputPathTemplate?: unknown;
  imageOutputPathTemplate?: unknown;
};

export function firstFormat(raw: string): ExportFormat | undefined {
  const formats = JSON.parse(raw)?.exportFormats;
  const entry = Array.isArray(formats) && formats[0];
  if (entry && typeof entry === "object" && !Array.isArray(entry)) return entry;
}

// The connector template places unescaped metadata inside double quotes.
// Repair only invalid, single-line quoted scalars (e.g. a title with quotes).
// Refuse any remaining YAML error before creating images or touching the note.
function validateFrontmatter(text: string) {
  const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (front?.index !== 0) {
    if (/^\uFEFF?---[ \t]*\r?\n/.test(text))
      throw Error("Unclosed YAML frontmatter.");
    return text;
  }
  const check = (s: string) =>
    parse(s, { schema: "failsafe", maxAliasCount: 10 });
  try {
    check(front[1]);
    return text;
  } catch {
    const fixed = front[1].replace(
      /^([\w-]+:[ \t]*)"(.*)"$/gm,
      (line, key, value) => {
        try {
          check(line);
          return line;
        } catch {
          return key + JSON.stringify(value);
        }
      },
    );
    check(fixed);
    return text.replace(front[1], () => fixed);
  }
}

// A full refresh is explicit. A new import date alone is never a reason
// to rewrite the document or take a backup.
export function fullNote(rendered: string, previous?: string) {
  const finished = finish(rendered, previous);
  const text = validateFrontmatter(finished);
  if (text !== finished) {
    const after = retained(text);
    for (const [name, body] of retained(finished))
      if (after.get(name) !== body)
        throw Error("Cannot repair protected YAML.");
  }
  if (
    previous !== undefined &&
    text.replace(importPattern, "") === previous.replace(importPattern, "")
  )
    return previous;
  return text;
}
