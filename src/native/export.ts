import { localLink, nativeLink, wikiText } from "./links";
import { msg } from "./locale";
import {
  configFile,
  firstFormat,
  type ExportFormat,
  fullNote,
} from "../core/integration";
import { citation, metadata, obsidianURI } from "../core/locator";
import { toMarkdown } from "../core/markdown";
import { retained, checkSync } from "../core/persist";
import { childNotes, context, loadItem } from "../core/zotero-data";
import {
  type CatalogIO,
  type Reference,
  type Catalog,
  config,
  currentAccount,
  positiveID,
  prose,
  safePath,
  choose,
  record,
  NoMatch,
  ExportPaused,
} from "./catalog";

const markerError = () =>
  Error(msg("Check both protected block names and their order."));

function protectedBlocks(text: string) {
  try {
    return retained(text);
  } catch {
    throw markerError();
  }
}

export function region(text: string) {
  const names = [...protectedBlocks(text).keys()];
  const markers = names.flatMap((name) => [
    "%% begin " + name + " %%",
    "%% end " + name + " %%",
  ]);
  const { body, invalid } = metadata(text.replace(/^\uFEFF/, ""));
  if (invalid && !body)
    throw Error(
      msg(
        "Check the template frontmatter and protected blocks against the existing note.",
      ),
    );
  const visible = prose(body, false);
  const positions = markers.map((s) => text.indexOf(s));
  if (
    names.length !== 2 ||
    positions.some(
      (p, i) =>
        p < 0 ||
        !visible.includes(markers[i]) ||
        p !== text.lastIndexOf(markers[i]) ||
        (i > 0 && positions[i - 1] >= p),
    ) ||
    text.match(/%%\s*(?:begin|end)\s+/gi)?.length !== 4
  )
    throw Error(msg("Check both protected block names and their order."));
  const a = positions[1] + markers[1].length,
    b = positions[2];
  return {
    names,
    before: text.slice(0, a),
    body: text.slice(a, b),
    after: text.slice(b),
  };
}
type Base = {
  hash: string;
  children: string[];
  blank?: string[];
  normalizedHash?: string;
  ownership?: string;
  recipe?: string;
  imageRecipe?: string;
};
type Pending = { pending: string; fileHash: string; proposed?: Base };
type Comparison = { raw: string | undefined; base: Base; conflict?: boolean };
const normalizeArea = (s: string) =>
  s.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
function lostOwner(base: Base, children: string[], blank: string[]) {
  return base.children.some(
    (k) =>
      !children.includes(k) || (blank.includes(k) && !base.blank?.includes(k)),
  );
}
export function plan(
  text: string,
  rendered: string,
  hash: string,
  base: Base | undefined,
  children: string[],
  write: boolean,
  blank: string[] = [],
) {
  const { names, before, body, after } = region(text);
  const proposed = region(rendered);
  if (names.some((name, i) => name !== proposed.names[i]))
    throw Error(msg("Check both protected block names and their order."));
  const next = proposed.body;
  if (base && lostOwner(base, children, blank))
    throw new ExportPaused(msg("Child removed, moved or excluded."));
  const hasContent = children.length > blank.length;
  if (hasContent !== Boolean(normalizeArea(next)))
    throw Error(msg("Empty or inconsistent template output."));
  if (normalizeArea(next) === normalizeArea(body)) return text;
  if (!base || base.hash !== hash)
    throw new ExportPaused(
      base
        ? msg("External edit in import area.")
        : msg("Import area differs. No verified baseline."),
    );
  if (!hasContent)
    throw new ExportPaused(msg("Child removed, moved or excluded."));
  if (!write)
    throw new ExportPaused(msg("Changes pending the next native save."));
  return (
    before +
    next.replace(/\r?\n/g, body.includes("\r\n") ? "\r\n" : "\n") +
    after
  );
}
export interface Disk extends CatalogIO {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<Uint8Array>;
  write(
    path: string,
    bytes: Uint8Array,
    options: { mode: "create"; flush: true },
  ): Promise<unknown>;
  writeUTF8(
    path: string,
    text: string,
    options: { mode: "create"; flush: true } | { tmpPath: string; flush: true },
  ): Promise<unknown>;
  makeDirectory(
    path: string,
    options: { ignoreExisting: true; createAncestors?: true },
  ): Promise<void>;
  copy(
    source: string,
    dest: string,
    options: { noOverwrite: true },
  ): Promise<void>;
  move(
    source: string,
    dest: string,
    options?: { noOverwrite: true },
  ): Promise<void>;
  remove(path: string, options?: { ignoreAbsent: true }): Promise<void>;
}

// Path templates must resolve completely. Only validate fields used by this action.
function configuredPath(
  value: unknown,
  render: (json: string) => string,
  data: object,
  image: boolean,
) {
  const error = image
    ? msg("Set a valid image folder in the first Zotero Integration format.")
    : msg("Set a valid output file in the first Zotero Integration format.");
  if (typeof value !== "string" || !value.trim()) throw Error(error);
  let result: string;
  try {
    result = render(JSON.stringify({ source: value, data, strictPath: true }));
  } catch {
    throw Error(error);
  }
  if (image) result = result.replace(/\/$/, "");
  if (
    !result ||
    result.endsWith("/") ||
    result.includes("{{") ||
    result.includes("{%") ||
    result.includes("{#") ||
    (image && /[\[\]#|]/.test(result))
  )
    throw Error(error);
  return result;
}

function relativePath(value: string) {
  if (
    value
      .split("/")
      .some(
        (part) =>
          !part.trim() ||
          part !== part.trim() ||
          part.startsWith(".") ||
          /[\\:\x00-\x1f\x7f]|%(?:2e|2f|5c|00|25)/i.test(part),
      )
  )
    throw Error(
      msg("Unsafe export path. Use a relative path inside the selected vault."),
    );
  return value;
}

async function loadFormat(
  io: Disk,
  path: (p: string, plugin?: boolean) => string,
) {
  const configError = msg(
    "Check the first export format in Zotero Integration and its settings file.",
  );
  const templateError = msg(
    "Set a readable, nonempty template file in the first Zotero Integration format.",
  );
  const config = path(configFile, true);
  let raw: string, format: ExportFormat | undefined;
  try {
    if (!(await io.exists(config))) throw Error();
    raw = await io.readUTF8(config);
    format = firstFormat(raw);
  } catch {
    throw Error(configError);
  }
  if (!format) throw Error(configError);
  if (typeof format.templatePath !== "string" || !format.templatePath.trim())
    throw Error(templateError);
  const template = path(relativePath(format.templatePath));
  try {
    if (
      !(await io.exists(template)) ||
      (await io.stat(template)).type !== "regular"
    )
      throw Error();
    const source = await io.readUTF8(template);
    if (!source.trim()) throw Error();
    return { raw, format, template, source };
  } catch {
    throw Error(templateError);
  }
}

// Check every destination before creating even a backup or a parent directory.
async function validateDestinations(
  io: Disk,
  root: string,
  file: string,
  targets: string[],
) {
  const invalid = msg(
    "Check the output file and image folder for path conflicts in Zotero Integration.",
  );
  const files = new Set([file, ...targets]);
  const folders = new Set<string>();
  for (const target of files) {
    let dir = root;
    for (const part of target
      .slice(root.length + 1)
      .split("/")
      .slice(0, -1)) {
      dir += "/" + part;
      if (folders.has(dir)) continue;
      if (
        files.has(dir) ||
        ((await io.exists(dir)) && (await io.stat(dir)).type !== "directory")
      )
        throw Error(invalid);
      folders.add(dir);
    }
  }
  for (const target of targets)
    if (
      target === file ||
      ((await io.exists(target)) && (await io.stat(target)).type !== "regular")
    )
      throw Error(invalid);
}

type Inputs = {
  z: any;
  io: Disk;
  win: any;
  catalog: Catalog;
  render: (s: string) => string;
};
export type Command = "open" | "create" | "refresh";
// Read-only checks must not create profile files. Retain their comparisons
// across editor instances sharing the same disk, until a write supersedes them.
const comparisons = new WeakMap<Disk, Map<string, Comparison>>();
export function exporter({ z, io, win, catalog, render }: Inputs) {
  const memory = comparisons.get(io) ?? new Map<string, Comparison>();
  comparisons.set(io, memory);
  const dir = z.Profile.dir + "/obsidian-live";
  const digest = async (value: string | Uint8Array) => {
    const bytes =
      typeof value === "string" ? new win.TextEncoder().encode(value) : value;
    const hash = await win.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
  };
  const decode = (bytes: Uint8Array) =>
    new win.TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  const changed = () =>
    new ExportPaused(msg("File or editor changed. Review and retry."));
  async function imageDigest(path: string) {
    const stat = await io.stat(path);
    if (stat.type !== "regular" || !stat.size) throw changed();
    const bytes = await io.read(path);
    if (!bytes.length || bytes.length !== stat.size) throw changed();
    return digest(bytes);
  }
  return async (
    parent: any,
    action: "check" | "save" | Command,
    valid: () => boolean,
    preview?: (s: string) => void,
    matched?: (filename: string) => void,
  ) => {
    const c = config(z),
      root = c.root;
    if (!root) throw Error(msg("Choose a vault in Settings."));
    const path = (r: string, plugin = false) =>
      safePath(root, root + "/" + r, catalog.symlink, plugin);
    const { libraryID, key: parentKey } = parent;
    const lib = z.Libraries.get(libraryID);
    const libraryType = lib.libraryType,
      groupID = libraryType === "group" ? lib.groupID : undefined;
    const signature = (settings: typeof c) =>
      JSON.stringify([settings, String(settings.filter), String(settings.zot)]);
    const binding = signature(c);
    if (
      parent.deleted ||
      !parent.isRegularItem() ||
      (libraryType === "group" && !positiveID(groupID)) ||
      !["user", "group"].includes(lib.libraryType)
    )
      throw Error(msg("Parent unavailable."));
    await loadItem(parent, "itemData");
    const id =
      (lib.libraryType === "group" ? "groups/" + lib.groupID : "library") +
      "/" +
      parent.key;
    const cite = citation(parent, z.BetterBibTeX);
    const create = action === "create";
    const manual = create || action === "refresh";
    if (!valid() || config(z).root !== root) return "";
    const settings = action === "open" ? undefined : await loadFormat(io, path);
    if (!valid() || config(z).root !== root) return "";
    // Read the active account only for a personal web identity. Pin it
    // for this operation, including the output and both write checks.
    let requiredAccount: string | undefined;
    const account = () => {
      const active = currentAccount(z);
      if (requiredAccount && requiredAccount !== active) throw changed();
      requiredAccount ??= active;
      return active;
    };
    const names: Reference[] = [];
    const lookup = (rows?: Reference[]) =>
      catalog.match(c, id, cite, rows, account).catch((e) => {
        if (create && e instanceof NoMatch) return undefined;
        throw e;
      });
    const match = await lookup(names);
    if (match) matched?.(match.path.split("/").pop()!);
    if (create && match)
      throw Error(msg("A matching note already exists. Use Open in Obsidian."));
    if (manual && (!cite || /[\\/:\x00-\x1f]/.test(cite)))
      throw Error(msg("A valid citation key is required."));
    const current = () =>
      valid() &&
      !parent.deleted &&
      parent.isRegularItem() &&
      parent.key === parentKey &&
      parent.libraryID === libraryID &&
      z.Libraries.get(libraryID)?.libraryType === libraryType &&
      (libraryType !== "group" ||
        z.Libraries.get(libraryID)?.groupID === groupID) &&
      (!requiredAccount || account() === requiredAccount) &&
      signature(config(z)) === binding &&
      citation(parent, z.BetterBibTeX) === cite;

    if (!valid()) return "";
    async function uniqueCitation() {
      if (!match?.fallback && !create) return;
      // Unqualified citation keys cannot distinguish personal and group libraries.
      for (const library of z.Libraries.getAll()) {
        if (!["user", "group"].includes(library.libraryType)) continue;
        const ids = await z.Items.getAll(library.libraryID, true, false, true);
        for (let at = 0; at < ids.length; at += 200) {
          if (!valid()) return "";
          for (const other of await z.Items.getAsync(ids.slice(at, at + 200))) {
            if (other?.id === parent.id) continue;
            if (
              other?.isRegularItem() &&
              citation(other, z.BetterBibTeX).toLowerCase() ===
                cite.toLowerCase()
            )
              throw new ExportPaused(
                msg("Duplicate citation key. Add Open in Zotero."),
              );
          }
        }
      }
    }
    await uniqueCitation();
    if (!current()) return "";
    if (action === "open" && match) {
      await z.launchURL(
        obsidianURI(c, safePath(root, match.path, catalog.symlink)),
      );
      return "";
    }
    const initial = match
      ? await io.read(safePath(root, match.path, catalog.symlink))
      : undefined;
    const text = initial && decode(initial);
    if (
      text !== undefined &&
      choose([record(c, match!.path, text)], id, cite, account).fallback !==
        match!.fallback
    )
      throw new ExportPaused(msg("File or editor changed. Review and retry."));
    if (!settings) return "";
    const { raw, format: fmt, template, source } = settings;
    if (match?.path === template)
      throw Error(msg("Choose a template separate from the exported note."));
    if (action === "refresh") {
      try {
        checkSync(text!);
      } catch {
        throw markerError();
      }
    }
    const {
      rendered,
      keys,
      blank,
      copies,
      destinations,
      data,
      childrenCurrent,
      reloadChildren,
      contributions,
    } = await prepareImport({
      z,
      win,
      render,
      io,
      names,
      parent,
      cite,
      root,
      path,
      fmt,
      source,
      manual,
      previous: text,
    });
    let file = match?.path;
    if (!file) {
      const output = relativePath(
        configuredPath(fmt.outputPathTemplate, render, data, false),
      );
      file = path(/\.md$/i.test(output) ? output : output + ".md");
    }
    const targets = [...destinations.keys()];
    await validateDestinations(io, root, file, targets);
    if (create && (await io.exists(file)))
      throw Error(msg("Output file already exists."));
    const expected = new Map<string, string>();
    for (const t of targets) {
      const hash = await imageDigest(
        copies.get(t) ?? safePath(root, t, catalog.symlink),
      );
      // An existing export can outlive the local cache. When both exist
      // refuse collisions instead of linking to an unrelated vault image.
      const source = destinations.get(t)?.from;
      if (
        !copies.has(t) &&
        source &&
        (await io.exists(source)) &&
        (await imageDigest(source)) !== hash
      )
        throw changed();
      expected.set(t, hash);
    }
    const key =
      parent.libraryID +
      "-" +
      parent.key +
      "-" +
      (await digest(JSON.stringify([root, file, id])));
    const state = dir + "/" + key + ".json";
    const ownership = await digest(JSON.stringify(contributions));
    const readState = async () => {
      if (catalog.symlink(dir) || catalog.symlink(state))
        throw Error("Unsafe backup path.");
      if (!(await io.exists(state))) return undefined;
      if ((await io.stat(state)).type !== "regular") throw changed();
      return io.readUTF8(state);
    };
    const initialState = await readState();
    const stored: Base | Pending | undefined =
      initialState === undefined ? undefined : JSON.parse(initialState);
    const cached = memory.get(key);
    if (cached && cached.raw !== initialState) {
      memory.delete(key);
      throw changed();
    }
    if (cached?.conflict && !create && action !== "check")
      throw new ExportPaused(msg("Child removed, moved or excluded."));
    const interrupted = stored && "pending" in stored ? stored : undefined;
    let base: Base | undefined =
      cached?.base ?? (stored && !("pending" in stored) ? stored : undefined);
    if (interrupted && !create && !cached) {
      // Only a fresh comparison of the exact completed note and intended
      // contributions can recover an interrupted profile write.
      if (
        action !== "check" ||
        !initial ||
        interrupted.fileHash !== (await digest(initial)) ||
        interrupted.proposed?.ownership !== ownership
      )
        throw changed();
      base = interrupted.proposed;
    }
    const imageRecipe = targets.length
      ? await digest(JSON.stringify(fmt.imageOutputPathTemplate))
      : undefined;
    // Equal text does not prove that the same child produced it. Guard
    // ownership before preview, recipe checks or any baseline replacement.
    // A read-only recheck may recognize a deliberately reconciled area.
    if (action === "refresh" && blank.length && !base)
      throw new ExportPaused(msg("Empty child note. Restore its content."));
    if (base && text !== undefined) {
      const sameArea =
        normalizeArea(region(text).body) ===
        normalizeArea(region(rendered).body);
      let differentSplit =
        sameArea &&
        (keys.length !== base.children.length ||
          (base.ownership !== undefined && base.ownership !== ownership));
      const removed = lostOwner(base, keys, blank);
      // A new blank can join a read-only comparison only if removing
      // exactly those empty contributions reproduces all prior evidence.
      if (
        action === "check" &&
        differentSplit &&
        !removed &&
        !interrupted &&
        !cached?.conflict &&
        base.ownership &&
        keys.length > base.children.length &&
        base.hash === (await digest(region(text).body)) &&
        base.imageRecipe === imageRecipe &&
        base.recipe === (await recipeFor(record(c, file, text)))
      ) {
        const prior = new Set(base.children);
        const emptyAdditions = contributions.every(
          ([k, body]) => prior.has(k) || (blank.includes(k) && body === ""),
        );
        const existing = contributions.filter(([k]) => prior.has(k));
        if (
          emptyAdditions &&
          (await digest(JSON.stringify(existing))) === base.ownership
        )
          differentSplit = false;
      }
      if (removed || differentSplit) {
        // Keep the old evidence, never the proposed split. A rejected
        // comparison requires a new successful check in this session.
        if (differentSplit)
          memory.set(key, { raw: initialState, base, conflict: true });
        const area = normalizeArea(region(text).body);
        if (
          action !== "check" ||
          !base.normalizedHash ||
          base.normalizedHash === (await digest(area)) ||
          area !== normalizeArea(region(rendered).body)
        )
          throw new ExportPaused(msg("Child removed, moved or excluded."));
        base = undefined;
      }
    }
    // Bind automatic authority to the exact rendering recipe. A legacy
    // state or a changed layout can be reverified by equality only.
    function recipeFor(entry: ReturnType<typeof record>) {
      const { links, legacy, keys, explicit } = entry;
      return digest(
        JSON.stringify([
          template,
          source,
          [...protectedBlocks(rendered).keys()],
          binding,
          cite,
          links,
          explicit,
          legacy,
          keys,
          ...(entry.owners.length ? [entry.owners] : []),
        ]),
      );
    }
    let result: string;
    if (manual) {
      if (
        text !== undefined &&
        protectedBlocks(text).size === 2 &&
        protectedBlocks(rendered).size !== 2
      )
        throw markerError();
      // A previous successful export still protects against an edited import or a removed child.
      if (text !== undefined && base)
        plan(
          text,
          rendered,
          await digest(region(text).body),
          base,
          keys,
          true,
          blank,
        );
      try {
        result = fullNote(rendered, text);
      } catch {
        throw Error(
          msg(
            "Check the template frontmatter and protected blocks against the existing note.",
          ),
        );
      }
      if (!result.trim())
        throw Error(msg("Empty or inconsistent template output."));
    } else {
      if (!interrupted) preview?.(region(rendered).body);
      result = plan(
        text!,
        rendered,
        await digest(region(text!).body),
        base?.recipe === (await recipeFor(record(c, file, text!))) &&
          (!imageRecipe ||
            !base.imageRecipe ||
            base.imageRecipe === imageRecipe)
          ? base
          : undefined,
        keys,
        action === "save",
        blank,
      );
    }
    const output = record(c, file, result);
    let verified: Base | undefined;
    // Manual-only templates can contain additional persist blocks. Never
    // issue an automatic export baseline for those custom layouts.
    const blocks = manual ? protectedBlocks(result) : undefined;
    if (!blocks || blocks.size === 2) {
      const body = region(result).body;
      if (manual) plan(result, rendered, "", undefined, keys, false, blank);
      verified = {
        hash: await digest(body),
        children: keys,
        ownership,
        blank,
        normalizedHash: await digest(normalizeArea(body)),
        recipe: await recipeFor(output),
        imageRecipe,
      };
    }
    if (match) {
      const after = choose([output], id, cite, account);
      if (!match.fallback && after.fallback) throw changed();
    } else if (
      output.explicit ||
      output.labels ||
      output.ambiguousURI ||
      output.ambiguousKey ||
      output.legacy.length
    ) {
      // A manual-only layout can lack an identifier. If the template
      // supplies one it must identify this parent, even outside a filter.
      choose([{ ...output, eligible: true }], id, cite, account);
    }
    if (!childrenCurrent()) throw changed();
    if (!current()) return "";
    if (result === text) {
      if (copies.size)
        throw new ExportPaused(msg("Restore missing vault images."));
      if ((await readState()) !== initialState) throw changed();
      if (
        interrupted &&
        !cached &&
        (verified?.recipe !== interrupted.proposed?.recipe ||
          verified?.imageRecipe !== interrupted.proposed?.imageRecipe)
      )
        throw changed();
      if (!current()) return "";
      if (verified) memory.set(key, { raw: initialState, base: verified });
      return (
        (manual ? msg("Already up to date · ") : msg("Verified · ")) +
        file.split("/").pop()
      );
    }
    if (manual) {
      const accepted = z.Prompt.confirm({
        window: win,
        title: "Obsidian Live Note",
        text:
          (create
            ? msg("Create a new Markdown file from saved Zotero data?")
            : msg(
                "Replace everything outside persist blocks, including personal edits and metadata, with saved Zotero data? A backup will be kept in your Zotero profile.",
              )) +
          "\n\n" +
          file,
        button0: create ? msg("Create") : msg("Refresh Entire Note"),
        button1: z.Prompt.BUTTON_TITLE_CANCEL,
        defaultButton: 1,
      });
      if (accepted !== 0 || !current()) return "";
    }
    const original = initial && (await digest(initial));
    const fileHash = await digest(result);
    const reservation =
      verified || initialState !== undefined
        ? JSON.stringify({
            pending: win.crypto.randomUUID(),
            fileHash,
            proposed: verified,
          })
        : undefined;
    async function updateState(
      expected: string | undefined,
      next: string | undefined,
    ) {
      if ((await readState()) !== expected) throw changed();
      if (next === undefined) await io.remove(state);
      else {
        const tmpPath = state + "." + win.crypto.randomUUID();
        if (catalog.symlink(tmpPath) || (await io.exists(tmpPath)))
          throw changed();
        await io.writeUTF8(state, next, { tmpPath, flush: true });
      }
      if ((await readState()) !== next) throw changed();
    }
    const check = async (expectedState: string | undefined) => {
      if (!current()) throw Error(msg("Export cancelled."));
      const latest = await loadFormat(io, path);
      if (
        latest.raw !== raw ||
        latest.template !== template ||
        latest.source !== source
      )
        throw Error(
          msg("The export format or template changed. Review it and retry."),
        );
      // A confirmation dialog can remain open indefinitely. Recheck both
      // library uniqueness and the strict, uncached vault match.
      await uniqueCitation();
      const latestMatch = await lookup().catch((e) => {
        if (e instanceof NoMatch) throw changed();
        throw e;
      });
      if (
        latestMatch?.path !== match?.path ||
        latestMatch?.fallback !== match?.fallback
      )
        throw changed();
      await validateDestinations(io, root, file, targets);
      for (const t of targets) {
        const exists = await io.exists(safePath(root, t, catalog.symlink));
        if (copies.has(t) && exists)
          throw new ExportPaused(
            msg("File or editor changed. Review and retry."),
          );
        if (!copies.has(t) && !exists)
          throw new ExportPaused(msg("Restore missing vault images."));
        if (
          (await imageDigest(
            copies.get(t) ?? safePath(root, t, catalog.symlink),
          )) !== expected.get(t)
        )
          throw changed();
      }
      // The item cache may have replaced a child while the prompt or
      // staging operation was in progress. Resolve the current objects.
      await reloadChildren();
      if ((await readState()) !== expectedState) throw changed();
      const target = safePath(root, file, catalog.symlink);
      if (
        !current() ||
        (create
          ? await io.exists(target)
          : (await io.stat(target)).type !== "regular" ||
            (await digest(await io.read(target))) !== original)
      )
        throw new ExportPaused(
          msg("File or editor changed. Review and retry."),
        );
    };
    await check(initialState);
    if (!current()) throw Error(msg("Export cancelled."));
    if (!childrenCurrent()) throw changed();
    if (initial) {
      const backup = dir + "/" + key + "-" + original + ".md";
      if (catalog.symlink(backup) || catalog.symlink(dir))
        throw Error("Unsafe backup path.");
      await io.makeDirectory(dir, { ignoreExisting: true });
      if (!(await io.exists(backup)))
        await io.write(backup, initial, { mode: "create", flush: true });
      if ((await digest(await io.read(backup))) !== original)
        throw Error(msg("Backup verification failed."));
    } else if (reservation) {
      await io.makeDirectory(dir, { ignoreExisting: true });
    }
    const temp = file + ".zon-tmp-" + win.crypto.randomUUID();
    const created = new Map<string, string>();
    let moved = false,
      attempted = false,
      staged = false;
    try {
      // Replace superseded authorization with a verified pending record
      // before writing the vault. A crash must never revive the old owner.
      if (reservation) await updateState(initialState, reservation);
      if (create)
        await io.makeDirectory(file.slice(0, file.lastIndexOf("/")), {
          createAncestors: true,
          ignoreExisting: true,
        });
      for (const [to, from] of copies) {
        await io.makeDirectory(
          safePath(root, to, catalog.symlink).slice(0, to.lastIndexOf("/")),
          { createAncestors: true, ignoreExisting: true },
        );
        const imageHash = expected.get(to)!;
        if ((await imageDigest(from)) !== imageHash) throw changed();
        await io.copy(from, safePath(root, to, catalog.symlink), {
          noOverwrite: true,
        });
        created.set(to, imageHash);
        if (
          (await digest(await io.read(safePath(root, to, catalog.symlink)))) !==
          imageHash
        )
          throw new ExportPaused(
            msg("File or editor changed. Review and retry."),
          );
        copies.delete(to);
      }
      await io.writeUTF8(safePath(root, temp, catalog.symlink), result, {
        mode: "create",
        flush: true,
      });
      staged = true;
      await check(reservation);
      if (
        decode(await io.read(safePath(root, temp, catalog.symlink))) !== result
      )
        throw changed();
      if ((await readState()) !== reservation) throw changed();
      if (!current()) throw Error(msg("Export cancelled."));
      if (!childrenCurrent()) throw changed();
      attempted = true;
      await io.move(
        safePath(root, temp, catalog.symlink),
        safePath(root, file, catalog.symlink),
        create ? { noOverwrite: true } : undefined,
      );
      moved = true;
      if (create) catalog.invalidateLinks();
      memory.delete(key);
      if (reservation) {
        if (
          (await digest(
            await io.read(safePath(root, file, catalog.symlink)),
          )) !== fileHash
        )
          throw changed();
        await updateState(reservation, verified && JSON.stringify(verified));
      }
      return (
        (create ? msg("Created · ") : msg("Exported · ")) +
        file.split("/").pop()
      );
    } finally {
      if (!moved) {
        // A move may take effect and then report an error. Preserve the
        // note, its images and the pending state if the result is present.
        const target = safePath(root, file, catalog.symlink);
        const now = (await io.exists(target))
          ? await digest(await io.read(target))
          : undefined;
        if (now !== original) memory.delete(key);
        if (attempted && now === fileHash) throw changed();
        if (
          staged &&
          (await io.exists(temp)) &&
          decode(await io.read(safePath(root, temp, catalog.symlink))) ===
            result
        )
          await io.remove(safePath(root, temp, catalog.symlink), {
            ignoreAbsent: true,
          });
        for (const [dest, hash] of created)
          if (
            (await io.exists(dest)) &&
            (await digest(
              await io.read(safePath(root, dest, catalog.symlink)),
            )) === hash
          )
            await io.remove(safePath(root, dest, catalog.symlink));
        // Roll back only our own reservation, and only when the exact
        // original note (or the original absence) is still in place.
        if (
          reservation &&
          now === original &&
          (await readState()) === reservation &&
          ((await io.exists(target))
            ? await digest(
                await io.read(safePath(root, target, catalog.symlink)),
              )
            : undefined) === original
        )
          await updateState(reservation, initialState);
      }
    }
  };
}

// Use an inert HTML document. In the XUL owner document node names are
// lowercase and Turndown silently loses code fences and math whitespace.
async function prepareImport({
  z,
  win,
  render,
  io,
  names,
  parent,
  cite,
  root,
  path,
  fmt,
  source,
  manual,
  previous,
}: Omit<Inputs, "catalog"> & {
  names: Reference[];
  parent: any;
  cite: string;
  root: string;
  path: (relative: string) => string;
  fmt: ExportFormat;
  source: string;
  manual: boolean;
  previous?: string;
}) {
  const copies = new Map<string, string>();
  const destinations = new Map<string, { id: number; from?: string }>();
  const candidates: { img: HTMLImageElement; child: any }[] = [];
  const recovered = new Map<HTMLAnchorElement, string>();
  const fragments = new Map<number, DocumentFragment>();
  const snapshots: ((candidate?: any) => boolean)[] = [];
  const input = await context(parent, z, (html, child) => {
    const { id, key, dateModified } = child;
    const tags = JSON.stringify(child.getTags());
    snapshots.push(
      (item = child) =>
        !item.deleted &&
        item.id === id &&
        item.key === key &&
        item.dateModified === dateModified &&
        (item.parentID === undefined || item.parentID === parent.id) &&
        (item.libraryID === undefined || item.libraryID === parent.libraryID) &&
        item.getNote() === html &&
        JSON.stringify(item.getTags()) === tags,
    );
    const template = win.document.implementation
      .createHTMLDocument("")
      .createElement("template");
    template.innerHTML = html;
    // Gecko's privileged innerHTML sanitizer removes relative and Zotero
    // hrefs. Recover only these values from an inert template. Never insert
    // this unsanitized parse into a live document.
    if (
      template.content.querySelector("a:not([href])") &&
      !/<\/template/i.test(html)
    ) {
      const raw = new win.DOMParser().parseFromString(
        "<template>" + html + "</template>",
        "text/html",
      );
      const original = raw
        .querySelector("template")
        ?.content.querySelectorAll("a");
      const anchors = template.content.querySelectorAll("a");
      if (original?.length === anchors.length) {
        anchors.forEach((a: HTMLAnchorElement, i: number) => {
          const href = original[i].getAttribute("href") || "";
          if (
            !a.hasAttribute("href") &&
            a.textContent === original[i].textContent
          ) {
            if (/^zotero:\/\/(?:select|open|open-pdf)\//i.test(href))
              a.setAttribute("href", href);
            else if (localLink(href)) recovered.set(a, href);
          }
        });
      }
    }
    fragments.set(child.id, template.content);
    for (const img of template.content.querySelectorAll("img"))
      candidates.push({ img, child });
    return "";
  });
  const childIds = JSON.stringify(parent.getNotes());
  let latest: any[] | undefined;
  async function reloadChildren() {
    const items: any[] = [];
    await childNotes(parent, z, (_html, item) => {
      items.push(item);
      return "";
    });
    latest = items;
  }
  // Keep a synchronous guard on both sets through the last await.
  const childrenCurrent = () =>
    childIds === JSON.stringify(parent.getNotes()) &&
    (!latest || latest.length === snapshots.length) &&
    snapshots.every((check, i) => check() && (!latest || check(latest[i])));
  const { data } = input;
  const all = data.notes;
  const inconsistent = () =>
    Error(msg("Empty or inconsistent template output."));
  if (
    new Set(all.map((n) => n.id)).size !== all.length ||
    new Set(all.map((n) => n.key)).size !== all.length ||
    all.some((n) => !n.key || !Number.isInteger(n.id))
  )
    throw inconsistent();
  function evaluate(options: object = {}) {
    try {
      return render(
        JSON.stringify({
          source,
          data,
          previous: manual ? previous : undefined,
          ...options,
        }),
      );
    } catch {
      throw Error(
        msg(
          "Check the syntax and fields of the selected Zotero Integration template.",
        ),
      );
    }
  }
  const included = new Set<number>(
    JSON.parse(evaluate({ inspectNotes: true })),
  );
  data.notes = all.filter((n) => included.has(n.id));
  const images = candidates.filter(({ child }) => included.has(child.id));
  if (images.length) {
    if (!cite || /[\\/:\[\]#|]/.test(cite))
      throw Error(msg("Check the image folder and citation key."));
    const folder = relativePath(
      configuredPath(fmt.imageOutputPathTemplate, render, data, true),
    );
    path(folder);
    for (const { img, child } of images) {
      const ann = img.getAttribute("data-annotation");
      const a = ann ? JSON.parse(decodeURIComponent(ann)) : null;
      const attached = img.getAttribute("data-attachment-key");
      const matches = input.images.filter((im) => im.id === a?.annotationKey);
      const annotation = matches[0];
      if (ann && matches.length !== 1)
        throw Error(
          msg("Restore the missing image attachment or annotation in Zotero."),
        );
      if (
        annotation?.parentKey &&
        !String(a.attachmentURI).endsWith("/items/" + annotation.parentKey)
      )
        throw Error(msg("Incomplete annotation link."));
      let from = annotation?.cache,
        name = annotation?.id,
        ext = "png";
      if (attached) {
        const attachment = await z.Items.getByLibraryAndKeyAsync(
          parent.libraryID,
          attached,
        );
        if (
          attachment?.parentID === child.id &&
          (!attachment.key || attachment.key === attached) &&
          (!attachment.libraryID ||
            attachment.libraryID === parent.libraryID) &&
          !attachment.deleted &&
          attachment.isFileAttachment()
        ) {
          const src = await attachment.getFilePathAsync();
          if (src && (!from || !(await io.exists(from)))) {
            from = src;
            name = name || attached;
            ext = /\.(png|jpe?g|gif|webp|avif)$/i.exec(src)?.[1] || "";
          }
        }
      }
      if (!name || !ext || !/^[A-Z0-9]{8}$/.test(name))
        throw Error(
          msg("Restore the missing image attachment or annotation in Zotero."),
        );
      const relative = folder + "/" + name + "." + ext;
      const target = path(relative);
      const owner = destinations.get(target);
      if (owner && (owner.id !== child.id || owner.from !== from))
        throw inconsistent();
      destinations.set(target, { id: child.id, from });
      if (!(await io.exists(target))) {
        if (
          !from ||
          !(await io.exists(from)) ||
          (await io.stat(from)).size === 0
        )
          throw Error(
            msg("Missing image · ") +
              name +
              msg(". Download the attachment or restore the cache."),
          );
        copies.set(target, from);
      } else if ((await io.stat(target)).size === 0)
        throw Error(msg("Empty image · ") + name);
      if (annotation) {
        if (!/\/items\/[A-Z0-9]{8}$/.test(a.attachmentURI))
          throw Error(msg("Incomplete annotation link."));
        data.annotations.push({
          id: name,
          type: "image",
          imageRelativePath: relative,
        });
      } else img.setAttribute("data-live-image", relative);
    }
  }
  for (const n of data.notes) {
    const fragment = fragments.get(n.id)!;
    for (const a of fragment.querySelectorAll("a")) {
      const href = a.getAttribute("href") || recovered.get(a) || "";
      if (
        !localLink(href) ||
        a.querySelector("img,code") ||
        a.closest("pre,code")
      )
        continue;
      const link = nativeLink(href, a.textContent || "", config(z), names);
      if (link) a.replaceWith(wikiText(link));
    }
    const content = toMarkdown(fragment);
    if (!content.trim()) {
      // A genuinely empty paragraph can participate in a verified loop.
      // Never classify dropped text or a missing embed as an empty child.
      if (
        fragment.textContent?.trim() ||
        fragment.querySelector(
          "img,iframe,object,svg,video,audio,[data-annotation]",
        )
      )
        throw new ExportPaused(msg("Empty child note. Restore its content."));
      continue;
    }
    n.note = content + "\n\n";
  }
  // Verify provenance, not substring equality. A second render tags each
  // emitted child and each executed persist boundary with fresh nonces.
  // Removing those tags must exactly reproduce the ordinary, filtered
  // output, even for indexed loops, duplicate prose or a template filter.
  const rendered = evaluate();
  const marker = win.crypto.randomUUID() as string;
  const token = (id: number, end: boolean) =>
    marker + (end ? "E" : "B") + id + ":";
  const notes = all.map((n) => ({
    ...n,
    note: !included.has(n.id)
      ? ""
      : !n.note
        ? token(n.id, false) + token(n.id, true)
        : n.note.replace(
            /^(\s*)([\s\S]*?\S)(\s*)$/,
            (_, left, body, right) =>
              left + token(n.id, false) + body + token(n.id, true) + right,
          ),
  }));
  const imageToken = marker + "I:";
  const annotations = data.annotations.map((image) => ({
    ...image,
    imageRelativePath: imageToken + image.imageRelativePath,
  }));
  const traced = evaluate({ marker, data: { ...data, notes, annotations } });
  const blocks = protectedBlocks(rendered);
  const boundary = new RegExp(marker + "(?=%% (?:begin|end) )", "g");
  if ((traced.match(boundary)?.length || 0) !== 2 * blocks.size)
    throw markerError();
  const marked = traced.replace(boundary, "");
  const automatic = !manual || blocks.size === 2;
  const area = automatic ? region(marked).body : marked;
  if (
    previous !== undefined &&
    [...protectedBlocks(marked).values()].some((value) =>
      value.includes(marker),
    )
  )
    throw inconsistent();
  const keys = [];
  const blank: string[] = [];
  const sections = new Map<number, string>();
  const contributions: { at: number; key: string; body: string }[] = [];
  let clean = marked;
  for (const n of data.notes) {
    const begin = token(n.id, false),
      end = token(n.id, true);
    const i = area.indexOf(begin),
      j = area.indexOf(end);
    if (
      i < 0 ||
      j < i ||
      Boolean(area.slice(i + begin.length, j).trim()) !== Boolean(n.note) ||
      i !== area.lastIndexOf(begin) ||
      j !== area.lastIndexOf(end)
    )
      throw inconsistent();
    const section = area.slice(i + begin.length, j);
    sections.set(n.id, section);
    contributions.push({
      at: i,
      key: n.key,
      body: section.replaceAll(imageToken, ""),
    });
    clean = clean.replace(begin, "").replace(end, "");
    if (!n.note) {
      if (!automatic)
        throw new ExportPaused(msg("Empty child note. Restore its content."));
      blank.push(n.key);
    }
    keys.push(n.key);
  }
  // A coincidental filename in a different child or a saved block
  // cannot stand in for an embed dropped by the template.
  const annotationPaths = new Set(
    data.annotations.map((a) => a.imageRelativePath),
  );
  for (const [target, { id }] of destinations) {
    const relative = target.slice(root.length + 1);
    if (annotationPaths.has(relative)) {
      if (!area.includes("![[" + imageToken + relative + "]]"))
        throw Error(msg("Template dropped an annotation image."));
    } else if (!sections.get(id)?.includes("![[" + relative + "]]"))
      throw Error(msg("Template dropped an attachment."));
  }
  clean = clean.replaceAll(imageToken, "");
  if (clean !== rendered || clean.includes(marker)) throw inconsistent();
  // A literal gap with no child output is a template error, even when
  // there is an older baseline with different owners.
  if (automatic && !sections.size && normalizeArea(region(rendered).body))
    throw inconsistent();
  return {
    rendered,
    data,
    copies,
    destinations,
    childrenCurrent,
    reloadChildren,
    // Keep the rendered split as well as the combined gap. Two children
    // can trade paragraphs without changing a single byte in the file.
    contributions: contributions
      .sort((a, b) => a.at - b.at)
      .map(({ key, body }) => [key, body]),
    keys,
    blank,
  };
}
