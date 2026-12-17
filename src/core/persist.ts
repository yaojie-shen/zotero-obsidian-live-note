// Same capture groups and flags as Zotero Integration 3.2.1.
export const persistPattern = /%% begin (.+?) %%([\w\W]*?)%% end \1 %%/gi;
export const importPattern = /%% Import Date: (\S+) %%\s*$/;
export function retained(text: string) {
  const blocks = new Map<string, string>();
  for (const [, name, body] of text.matchAll(persistPattern)) {
    if (blocks.has(name)) throw Error("Duplicate persist block: " + name);
    blocks.set(name, body);
  }
  if (
    (text.match(/%% (?:begin|end) .+? %%/gi)?.length || 0) !==
    blocks.size * 2
  )
    throw Error(
      "Incomplete or nested persist markers. Repair them before syncing.",
    );
  return blocks;
}
export function checkSync(text: string) {
  const blocks = retained(text);
  if (!blocks.size)
    throw Error(
      "Sync stopped. Add a complete persist block before refreshing.",
    );
  return blocks;
}

// Only generated regions adopt the document line endings. Never trim or
// normalize the captured bytes, even in a file with mixed line endings.
export function finish(rendered: string, previous?: string, now = new Date()) {
  const saved =
    previous === undefined ? new Map<string, string>() : checkSync(previous);
  const eol = previous?.includes("\r\n") ? "\r\n" : "\n";
  const emitted = retained(rendered);
  const names = [...emitted.keys()];
  const shared = names.filter((key) => saved.has(key));
  if (previous !== undefined && (!shared.length ||
      shared.some((key,i) => key !== [...saved.keys()].filter(k=>emitted.has(k))[i])))
    throw Error("Sync stopped. Check the names and order of protected blocks.");
  let result = rendered
    .replace(/\r?\n/g, eol)
    .replace(persistPattern, (raw, name, body) => {
      if (saved.has(name))
        return (
          "%% begin " +
          name +
          " %%" +
          saved.get(name) +
          "%% end " +
          name +
          " %%"
        );
      if (name === names.at(-1) && !body)
        return (
          "%% begin " + name + " %%" + eol + eol + "%% end " + name + " %%"
        );
      return raw;
    });
  for (const [name, body] of saved)
    if (!emitted.has(name))
      result +=
        eol +
        eol +
        "%% begin " +
        name +
        " %%" +
        body +
        "%% end " +
        name +
        " %%";
  if (emitted.size)
    result += eol + eol + "%% Import Date: " + now.toISOString() + " %%" + eol;
  const after = retained(result);
  for (const [key, value] of saved)
    if (after.get(key) !== value) throw Error("Cannot safely retain " + key);
  return result;
}

export function outsideNotes(text: string) {
  return text
    .replace(importPattern, "")
    .replace(persistPattern, "")
    .replace(/^---\r?\n[\s\S]*?^---[ \t]*\r?$/m, "")
    .replace(
      /^> \[!(?:info|abstract)\]- (?:Metadata|Abstract)\r?$(?:\n>[^\n]*)*/gm,
      "",
    )
    .trim();
}
