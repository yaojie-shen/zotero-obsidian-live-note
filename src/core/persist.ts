// Same capture groups and flags as Zotero Integration 3.2.1.
export const persistPattern = /%% begin (.+?) %%([\w\W]*?)%% end \1 %%/gi;
export const importPattern = /%% Import Date: (\S+) %%\s*$/;
export function retained(text: string) {
  const blocks = new Map<string, string>();
  for (const [raw, name, body] of text.matchAll(persistPattern)) {
    if (
      !name.trim() ||
      name !== name.trim() ||
      name.includes("%%") ||
      !raw.startsWith("%% begin " + name + " %%") ||
      !raw.endsWith("%% end " + name + " %%")
    )
      throw Error("Invalid persist block name.");
    if (blocks.has(name)) throw Error("Duplicate persist block: " + name);
    blocks.set(name, body);
  }
  if ((text.match(/%%\s*(?:begin|end)\s+/gi)?.length || 0) !== blocks.size * 2)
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
  const existing = [...saved.keys()].filter((key) => emitted.has(key));
  if (
    previous !== undefined &&
    (!shared.length ||
      shared.some((key, i) => key !== existing[i]) ||
      (names.length === 2 && shared.length !== 2))
  )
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
