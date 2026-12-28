import { previousImport, unverifiedImport } from "./legacy";
import { localLink, nativeLink, wikiText } from "./links";
import { msg } from "./locale";
import {
  annotationName,
  imageBaseName,
  checkFolders,
  destination,
  readFormat,
  type Format,
} from "./format";
import { fullNote } from "../core/integration";
import { citation, obsidianURI } from "../core/locator";
import { toMarkdown } from "../core/markdown";
import { retained, checkSync, persistPattern } from "../core/persist";
import { context, imageReference, loadItem } from "../core/zotero-data";
import {
  type CatalogIO,
  type Reference,
  type Catalog,
  config,
  optionsKey,
  visibleBody,
  safePath,
  choose,
  record,
  NoMatch,
  PendingSave,
  ExportPaused,
} from "./catalog";

function checkedBlocks(text: string) {
  try {
    return retained(text);
  } catch {
    throw Error(
      msg(
        "Check the persist blocks in the note and Zotero Integration template.",
      ),
    );
  }
}

const markerError = () =>
  Error(msg("Check both persist block names, markers and their order."));

export function region(text: string, expected?: string[]) {
  const names = [...checkedBlocks(text).keys()];
  if (names.length !== 2 || expected?.some((key, i) => key !== names[i]))
    throw markerError();
  const markers = names.flatMap((name) => [
    "%% begin " + name + " %%",
    "%% end " + name + " %%",
  ]);
  const positions = markers.map((s) => text.indexOf(s));
  const visible = visibleBody(text);
  if (
    positions.some(
      (p, i) =>
        p < 0 ||
        !visible.includes(markers[i]) ||
        p !== text.lastIndexOf(markers[i]) ||
        (i > 0 && positions[i - 1] >= p),
    )
  )
    throw markerError();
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
  legacy?: string;
  template?: string;
  style?: "linked" | "current";
};
const norm = (s: string) => s.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
export function plan(
  text: string,
  rendered: string,
  hash: string,
  base: Base | undefined,
  children: string[],
  write: boolean,
  review?: string,
) {
  const { names, before, body, after } = region(text);
  const next = region(rendered, names).body;
  if (Boolean(children.length) !== Boolean(norm(next)))
    throw Error(msg("Empty or inconsistent template output."));
  if (norm(next) === norm(body)) {
    // Only a legacy overstatement with the original verified bytes can
    // lose keys here. Equal output never establishes a new owner.
    if (
      base &&
      (children.some((k) => !base.children.includes(k)) ||
        (base.children.some((k) => !children.includes(k)) &&
          (base.template !== undefined || base.hash !== hash)))
    )
      throw new ExportPaused(msg("Child removed, moved or excluded."));
    return text;
  }
  if (review) throw new ExportPaused(review);
  if (!base || base.hash !== hash)
    throw new ExportPaused(
      base
        ? msg("External edit in import area.")
        : msg("Import area differs. No verified baseline."),
    );
  if (!children.length || base.children.some((k) => !children.includes(k)))
    throw new ExportPaused(msg("Child removed, moved or excluded."));
  if (!write)
    throw new PendingSave(msg("Changes pending the next native save."));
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
    options:
      | { mode: "create" | "overwrite"; flush: true }
      | { tmpPath: string; flush: true },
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
type ImagePlan = { from?: string; reusedSource?: string; hash: string };
type Inputs = {
  z: any;
  io: Disk;
  win: any;
  catalog: Catalog;
  render: (s: string) => string;
};
export type Command = "open" | "create" | "refresh";
export type NoteTarget = { path: string; options: string; identity: string };
export function exporter({ z, io, win, catalog, render }: Inputs) {
  const memory = new Map<string, { base: Base; state?: string }>();
  // A legacy baseline knows only previously exported keys. Only a live
  // comparison can distinguish a new child from one previously excluded.
  const observed = new Map<
    string,
    { ids: Set<number>; blank: Map<number, string> }
  >();
  const dir = z.Profile.dir + "/obsidian-live";
  const digest = async (value: string | Uint8Array) => {
    const bytes =
      typeof value === "string" ? new win.TextEncoder().encode(value) : value;
    const hash = await win.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
  };
  async function fileDigest(file: string) {
    if (!file.startsWith("/")) throw unverifiedImport();
    const parts = file.split("/");
    let part = "";
    for (const name of parts.slice(1)) {
      part += "/" + name;
      if (!name || name === "." || name === ".." || catalog.symlink(part))
        throw Error(msg("Restore missing vault images."));
    }
    await checkFolders(io, file);
    const stat = await io.stat(file);
    if (stat.type !== "regular" || !(stat.size > 0))
      throw Error(msg("Restore missing vault images."));
    const bytes = await io.read(file);
    if (bytes.length !== stat.size)
      throw new ExportPaused(msg("File or editor changed. Review and retry."));
    return digest(bytes);
  }
  const decode = (bytes: Uint8Array) =>
    new win.TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  return async (
    parent: any,
    action: "check" | "save" | Command | { open: NoteTarget },
    valid: () => boolean,
    preview?: (s: string) => void,
    matched?: (target: NoteTarget) => void,
  ) => {
    const auto = action === "save" || action === "check";
    const access = z.ObsidianLiveExport;
    if (auto && (!access?.accepting() || !valid())) return "";
    const grant:
      { current(): boolean; revoke(error: unknown): never } | undefined = auto
      ? await access.authorize()
      : undefined;
    const approved = () =>
      valid() &&
      (!auto || (access === z.ObsidianLiveExport && grant?.current() === true));
    if (auto && !approved()) return "";
    // A failed match or item render does not itself invalidate consent.
    // Check for a concurrent setup failure before reporting an item error.
    const itemFailure = async (error: unknown): Promise<never> => {
      if (auto && approved()) await access.authorize();
      throw error;
    };
    const c = config(z),
      root = c.root;
    if (!root) throw Error(msg("Choose a vault in Settings."));
    const path = (r: string, plugin = false) =>
      safePath(root, root + "/" + r, catalog.symlink, plugin);
    const { id: parentID, libraryID, key: itemKey } = parent;
    const lib = z.Libraries.get(libraryID);
    const options = optionsKey(c);
    const changed = () =>
      new ExportPaused(msg("File or editor changed. Review and retry."));
    if (
      parent.deleted ||
      !parent.isRegularItem() ||
      !["user", "group"].includes(lib.libraryType)
    )
      throw Error(msg("Parent unavailable."));
    await loadItem(parent, "itemData");
    const identity = (library: any) =>
      (library?.libraryType === "group"
        ? "groups/" + library.groupID
        : library?.libraryType === "user"
          ? "library"
          : "") +
      "/" +
      itemKey;
    const id = identity(lib);
    const cite = citation(parent, z.BetterBibTeX);
    const create = action === "create";
    const manual = create || action === "refresh";
    const names: Reference[] = [];
    const match = await catalog.match(c, id, cite, names).catch((e) => {
      if (create && e instanceof NoMatch) return undefined;
      return itemFailure(e);
    });
    if (create && match)
      throw Error(msg("A matching note already exists. Use Open in Obsidian."));
    if (manual && (!cite || /[\\/:\x00-\x1f]/.test(cite)))
      throw Error(msg("A valid citation key is required."));
    const current = () =>
      approved() &&
      !parent.deleted &&
      parent.isRegularItem() &&
      parent.id === parentID &&
      parent.libraryID === libraryID &&
      parent.key === itemKey &&
      identity(z.Libraries.get(libraryID)) === id &&
      dir === z.Profile.dir + "/obsidian-live" &&
      optionsKey(config(z)) === options &&
      citation(parent, z.BetterBibTeX) === cite;

    if (!valid()) return "";
    const unique = async () => {
      if (!match?.fallback && !create) return;
      // Unqualified citation keys cannot distinguish personal and group libraries.
      for (const library of z.Libraries.getAll()) {
        if (!["user", "group"].includes(library.libraryType)) continue;
        const ids = await z.Items.getAll(library.libraryID, true, false, true);
        for (let at = 0; at < ids.length; at += 200) {
          if (!current()) return;
          const batch = ids.slice(at, at + 200);
          const items = await z.Items.getAsync(batch);
          if (items.length !== batch.length || items.some((i: any) => !i))
            throw changed();
          for (const other of items) {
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
    };
    await unique();
    if (!current()) return "";
    // A toolbar action names the exact note shown when the user clicked.
    // A fresh unique match elsewhere, even with the same basename, cannot
    // silently redirect the click.
    if (
      typeof action === "object" &&
      (match?.path !== action.open.path ||
        options !== action.open.options ||
        id !== action.open.identity)
    )
      throw changed();
    const initial = match
      ? await io.read(safePath(root, match.path, catalog.symlink))
      : undefined;
    const text = initial && decode(initial);
    if (
      text !== undefined &&
      choose([record(c, match!.path, text)], id, cite).fallback !==
        match!.fallback
    )
      throw new ExportPaused(msg("File or editor changed. Review and retry."));
    if (!current()) return "";
    if (match && (action === "open" || typeof action === "object")) {
      await z.launchURL(
        obsidianURI(c, safePath(root, match.path, catalog.symlink)),
      );
      return "";
    }
    if (match) matched?.({ path: match.path, options, identity: id });
    if (action === "refresh") {
      try {
        checkSync(text!);
      } catch {
        throw Error(msg("Repair the note’s persist blocks before refreshing."));
      }
    }
    const settings = await readFormat(io, path).catch(grant?.revoke);
    // The scan can outlive the approved template. Compare the actual
    // source before giving it any item data, including on read-only checks.
    if (!current()) return "";
    if (auto) await access.authorize(settings);
    const verifySettings = async () => {
      if (auto && approved()) await access.authorize(settings);
      if (!(await settings.verify().catch(grant?.revoke)))
        throw Error(
          msg("Export settings or template changed. Review and retry."),
        );
    };
    const { format: fmt, source } = settings;
    const prepared = await prepareImport({
      fileDigest,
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
      allowBlank: action === "check",
      manual,
      previous: text,
    }).catch(itemFailure);
    const { keys, data, ids, fragments } = prepared;
    let { rendered, targets } = prepared;
    let file = match?.path;
    if (!file) {
      file = path(await destination("note", fmt, data, render, path, io));
      if (await io.exists(file))
        throw Error(msg("Output file already exists."));
    }
    // Vaults can be case-insensitive and normalize Unicode. A new
    // directory cannot also be the file we plan to create.
    const canonical = (p: string) => p.normalize().toLowerCase();
    const note = canonical(file),
      template = canonical(settings.template);
    if (
      note === template ||
      [...targets.keys()].some((target) => {
        const image = canonical(target);
        return (
          image === template ||
          image === note ||
          image.startsWith(note + "/") ||
          note.startsWith(image + "/")
        );
      })
    )
      throw Error(
        msg(
          "Choose separate paths for the template, note and images in Zotero Integration.",
        ),
      );
    const key =
      parent.libraryID +
      "-" +
      parent.key +
      "-" +
      (await digest(JSON.stringify([root, file, id])));
    const state = dir + "/" + key + ".json";
    if (catalog.symlink(dir) || catalog.symlink(state))
      throw Error("Unsafe backup path.");
    // An interrupted replacement must never fall back to the old JSON,
    // even if both owners rendered byte-identical import areas.
    const pending = state + ".pending";
    const interrupted = () =>
      new ExportPaused(
        msg(
          "Export interrupted. Review the note and its pending profile state.",
        ),
      );
    let guard: string | undefined;
    const checkPending = async () => {
      if (
        catalog.symlink(pending) ||
        (guard
          ? (await io.readUTF8(pending)) !== guard
          : await io.exists(pending))
      )
        throw interrupted();
    };
    await checkPending();
    const readState = async (): Promise<string | undefined> => {
      if (catalog.symlink(dir) || catalog.symlink(state)) throw interrupted();
      return (await io.exists(state)) ? io.readUTF8(state) : undefined;
    };
    const stored = await readState();
    const cached = memory.get(key);
    if (cached && cached.state !== stored) throw interrupted();
    const base: Base | undefined =
      cached?.base ?? (stored === undefined ? undefined : JSON.parse(stored));
    const verifyState = async () => {
      if ((await readState()) !== stored) throw interrupted();
      await checkPending();
    };
    const verifySelection = async () => {
      if (!current()) throw changed();
      await unique();
      // Zotero can evict or replace the cached parent while a prompt is open.
      const live = z.Items.getAll
        ? (await z.Items.getAsync([parentID]))[0]
        : parent;
      if (live !== parent || !current()) throw changed();
      await prepared.verifyInput().catch(itemFailure);
    };
    const verifyMatch = async () => {
      const latest = await catalog.match(c, id, cite).catch((error) => {
        if (create && error instanceof NoMatch) return undefined;
        return itemFailure(error);
      });
      if (latest?.path !== match?.path || latest?.fallback !== match?.fallback)
        throw changed();
    };
    // A stale proposal is no safer to offer for recovery than to publish.
    const verifyRead = async () => {
      await verifyMatch();
      await verifySettings();
      await verifySelection();
      await verifyState();
      if (
        !initial ||
        decode(await io.read(safePath(root, file, catalog.symlink))) !== text ||
        !current()
      )
        throw changed();
    };
    const templateHash = await digest(
      JSON.stringify([settings.template, source]),
    );
    const seen = observed.get(key);
    const added =
      base &&
      data.notes.some(
        (n) =>
          !base.children.includes(n.key) &&
          (!seen || (seen.ids.has(n.id) && seen.blank.get(n.id) !== n.key)),
      );
    const additionWarning = added
      ? msg(
          "Review the template filters and newly included children before refreshing the entire note.",
        )
      : undefined;
    function remember(verified: Base, state = stored) {
      memory.set(key, { base: verified, state });
      observed.set(key, {
        ids: new Set([...(seen?.ids ?? []), ...ids]),
        blank: new Map(
          data.notes.filter((n) => !n.note.trim()).map((n) => [n.id, n.key]),
        ),
      });
    }
    // Retention can discard proposed embeds. Only the final, generated
    // portion of the Markdown can justify copying files.
    const requiredEmbeds = (result: string) => {
      const generated =
        manual && checkedBlocks(result).size !== 2
          ? result.replace(persistPattern, "\n")
          : region(result).body;
      for (const image of prior?.images ?? data.annotations)
        if (!generated.includes("![[" + image.imageRelativePath + "]]"))
          throw Error(msg("Template dropped an annotation image."));
      for (const target of targets.keys())
        if (!generated.includes("![[" + target.slice(root.length + 1) + "]]"))
          throw Error(msg("Template dropped an attachment."));
    };
    let legacy: string | undefined;
    let prior: Awaited<ReturnType<typeof previousImport>> | undefined;
    if (
      !manual &&
      base &&
      ((base.style !== undefined &&
        base.style !== "linked" &&
        base.style !== "current") ||
        (base.style === "linked") !== (base.legacy !== undefined) ||
        (!base.style &&
          region(text!).body.includes("](" + data.desktopURI + ")") &&
          norm(region(text!).body) !== norm(region(rendered).body)))
    )
      throw unverifiedImport();
    // Try the older serializer only on first comparison, or when continuing
    // a previously proven style. Never reinterpret a current-format baseline.
    if (
      !manual &&
      (base?.legacy !== undefined ||
        (!base &&
          fragments.size === 1 &&
          fragments.get(data.notes[0]?.id)?.querySelector(".citation") &&
          norm(region(text!).body) !== norm(region(rendered).body)))
    ) {
      if (additionWarning || (base && base.template !== templateHash))
        throw unverifiedImport();
      requiredEmbeds(rendered);
      const { body, names: expected } = region(text!);
      if (base && base.hash !== (await digest(body)))
        throw new ExportPaused(msg("External edit in import area."));
      if (
        base &&
        (base.children.length !== keys.length ||
          base.children.some((k) => !keys.includes(k)))
      )
        throw new ExportPaused(msg("Child removed, moved or excluded."));
      const identity = record(c, file, text!);
      if (identity.links.length !== 1 || identity.links[0] !== id)
        throw unverifiedImport();
      prior = await previousImport({
        z,
        parent,
        prepared,
        previous: text!,
        identifies(value, uri) {
          const entry = record(c, file!, value);
          const target = uri
            .replace("zotero://select/", "")
            .replace("/items/", "/");
          return (
            entry.links.length === 1 &&
            entry.links[0] === target &&
            !choose([entry], target, cite).fallback
          );
        },
        path,
        fileDigest,
        render: prepared.renderSingle,
        area: (text) => region(text, expected),
        probe: win.crypto.randomUUID(),
      }).catch(() => {
        throw unverifiedImport();
      });
      await verifySettings();
      await checkPending();
      if (!current()) return "";
      const next = region(prior.rendered).body;
      if (
        !base &&
        body !== next.replace(/\r?\n/g, body.includes("\r\n") ? "\r\n" : "\n")
      ) {
        await verifyRead();
        preview?.(region(rendered).body);
        throw new ExportPaused(
          msg("Import area differs. No verified baseline."),
        );
      }
      legacy = await digest(
        JSON.stringify([
          key,
          settings.template,
          source,
          fmt,
          keys,
          prior.proof,
        ]),
      );
      if (base && base.legacy !== legacy) throw unverifiedImport();
      rendered = prior.rendered;
      targets = prior.targets;
      for (const target of targets.keys())
        if (canonical(target) === template || canonical(target) === note)
          throw unverifiedImport();
    }
    let result: string, proposal: string | undefined;
    if (manual) {
      // An existing pair must keep both names and their order, even
      // before this profile has verified the generated area.
      if (text !== undefined && !base && checkedBlocks(text).size === 2)
        region(rendered, region(text).names);
      // A previous successful export still protects against an edited import or a removed child.
      if (text !== undefined && base)
        plan(text, rendered, await digest(region(text).body), base, keys, true);
      try {
        result = fullNote(rendered, text);
      } catch {
        throw Error(
          msg("Check the Zotero Integration template syntax and output."),
        );
      }
      if (!result.trim())
        throw Error(msg("Empty or inconsistent template output."));
    } else {
      await verifySettings();
      if (!current()) return "";
      // A saved hash covers only the import area. A different template,
      // or a legacy state with no template digest, needs a fresh comparison.
      if (additionWarning) throw new ExportPaused(additionWarning);
      requiredEmbeds(rendered);
      let review: string | undefined;
      if (base?.children.some((k) => !keys.includes(k)))
        review = msg("Child removed, moved or excluded.");
      else if (base && base.template !== templateHash)
        review = msg(
          "Verify the template and import area before refreshing the entire note.",
        );
      if (!review && (!base || keys.every((k) => base.children.includes(k))))
        proposal = region(rendered).body;
      try {
        result = plan(
          text!,
          rendered,
          await digest(region(text!).body),
          base,
          keys,
          action === "save",
          review,
        );
      } catch (error) {
        if (
          proposal !== undefined &&
          error instanceof ExportPaused &&
          !(error instanceof PendingSave)
        ) {
          await verifyRead();
          preview?.(proposal);
        }
        throw error;
      }
    }
    requiredEmbeds(result);
    let verified: Base | undefined;
    // Manual-only templates can contain additional persist blocks. Never
    // issue an automatic export baseline for those custom layouts.
    const blocks = manual ? retained(result) : undefined;
    if (!blocks || blocks.size === 2) {
      const body = region(result).body;
      if (manual) plan(result, rendered, "", undefined, keys, false);
      verified = {
        hash: await digest(body),
        children: keys,
        template: templateHash,
        legacy,
        style: legacy ? "linked" : "current",
      };
    }
    if (!current()) return "";
    if (result === text) {
      if (additionWarning) throw new ExportPaused(additionWarning);
      if ([...targets.values()].some((asset) => asset.from))
        throw new ExportPaused(msg("Restore missing vault images."));
      await prior?.verify();
      await verifyRead();
      if (proposal !== undefined) preview?.(proposal);
      if (verified) remember(verified);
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
          (additionWarning ? "\n\n" + additionWarning : "") +
          "\n\n" +
          file,
        button0: create ? msg("Create") : msg("Refresh Entire Note"),
        button1: z.Prompt.BUTTON_TITLE_CANCEL,
        defaultButton: 1,
      });
      if (accepted !== 0 || !current()) return "";
    }
    const original = initial && (await digest(initial));
    const backup = dir + "/" + key + "-" + original + ".md";
    const inPlace = !create && /\/Library\/Mobile Documents\//.test(root);
    const temp = file + ".zon-tmp-" + win.crypto.randomUUID();
    const stagedHash = await digest(result);
    // Only destinations actually needed by this item matter. Check the
    // nearest existing parent before creating even a backup directory.
    async function writable(target: string) {
      if (!auto) return;
      let parent = target.slice(0, target.lastIndexOf("/"));
      while (parent !== root && !(await io.exists(parent)))
        parent = parent.slice(0, parent.lastIndexOf("/"));
      if (
        !z.File.pathToFile(parent).isWritable() ||
        (target === file && !z.File.pathToFile(target).isWritable())
      )
        throw Error(
          msg("Check write access to the matched note and its output folders."),
        );
    }
    const check = async (commit: boolean) => {
      await prior?.verify();
      await verifyMatch();
      await verifySettings();
      if (catalog.symlink(dir) || catalog.symlink(state)) throw changed();
      await checkFolders(io, state);
      if (
        initial &&
        (catalog.symlink(backup) ||
          ((commit || (await io.exists(backup))) &&
            (await fileDigest(backup)) !== original))
      )
        throw Error(msg("Backup verification failed."));
      for (const [to, { from, reusedSource, hash }] of targets) {
        if (reusedSource && (await fileDigest(reusedSource)) !== hash)
          throw changed();
        const target = safePath(root, to, catalog.symlink);
        if (from) {
          await checkFolders(io, target);
          await writable(target);
          if ((await fileDigest(from)) !== hash) throw changed();
        }
        if (
          from && !commit
            ? await io.exists(target)
            : !(await io.exists(target)) || (await fileDigest(target)) !== hash
        )
          throw changed();
      }
      const target = safePath(root, file, catalog.symlink);
      await checkFolders(io, target);
      await writable(target);
      if (!inPlace) {
        const stagedFile = safePath(root, temp, catalog.symlink);
        if (
          commit
            ? (await fileDigest(stagedFile)) !== stagedHash
            : await io.exists(stagedFile)
        )
          throw changed();
      }
      await verifySelection();
      await verifyState();
      const unchanged = await beforeWrite();
      if (
        (create
          ? await io.exists(target)
          : (await io.stat(target)).type !== "regular" ||
            (await digest(await io.read(target))) !== original) ||
        !current()
      )
        throw changed();
      return unchanged;
    };
    // A switch can change during any awaited check or staging operation.
    // After publication, finish recording its verified baseline even if
    // export is disabled while the move is already in progress.
    async function beforeWrite(): Promise<() => boolean> {
      if (!current()) throw changed();
      const unchanged = auto
        ? (await access.authorize(settings)).unchanged
        : current;
      if (!current()) throw changed();
      return unchanged;
    }
    await check(false);
    if (!current()) return "";
    if (initial) {
      if (catalog.symlink(backup) || catalog.symlink(dir))
        throw Error("Unsafe backup path.");
      await io.makeDirectory(dir, { ignoreExisting: true });
      if (!(await io.exists(backup))) {
        await beforeWrite();
        if (catalog.symlink(backup) || catalog.symlink(dir)) throw changed();
        await io.write(backup, initial, { mode: "create", flush: true });
      }
      if ((await digest(await io.read(backup))) !== original)
        throw Error(msg("Backup verification failed."));
    } else {
      await io.makeDirectory(file.slice(0, file.lastIndexOf("/")), {
        createAncestors: true,
        ignoreExisting: true,
      });
    }
    const created = new Map<string, string>();
    let moved = false;
    try {
      for (const [to, { from, hash }] of targets) {
        if (!from) continue;
        await beforeWrite();
        await io.makeDirectory(
          safePath(root, to, catalog.symlink).slice(0, to.lastIndexOf("/")),
          { createAncestors: true, ignoreExisting: true },
        );
        await beforeWrite();
        await io.copy(from, safePath(root, to, catalog.symlink), {
          noOverwrite: true,
        });
        created.set(to, hash);
      }
      if (!inPlace) {
        await beforeWrite();
        await io.writeUTF8(safePath(root, temp, catalog.symlink), result, {
          mode: "create",
          flush: true,
        });
        created.set(temp, stagedHash);
      }
      if (create && verified) {
        // Reserve an exclusive, flushed guard before publishing the note.
        // Keep it across failures until the new state is durable.
        await io.makeDirectory(dir, { ignoreExisting: true });
        if (catalog.symlink(dir) || catalog.symlink(pending))
          throw interrupted();
        await verifyState();
        const token = win.crypto.randomUUID();
        await io.writeUTF8(pending, token, { mode: "create", flush: true });
        guard = token;
      }
      // Keep the last approval check synchronous with move submission.
      // A refresh during the target read can outlast the captured bytes.
      // Wait, then repeat validation without staging or copying again.
      for (;;) {
        const unchanged = await check(true);
        if (!current()) throw Error(msg("Export cancelled."));
        if (unchanged()) break;
        await beforeWrite();
      }
      // Update existing files in iCloud Drive in place to preserve inode and
      // document ID and avoid iCloud conflict copies from temp-file renames.
      if (inPlace) {
        await io.writeUTF8(safePath(root, file, catalog.symlink), result, {
          mode: "overwrite",
          flush: true,
        });
      } else {
        await io.move(
          safePath(root, temp, catalog.symlink),
          safePath(root, file, catalog.symlink),
          create ? { noOverwrite: true } : undefined,
        );
      }
      moved = true;
      if (create) catalog.invalidateLinks();
      if (verified) {
        const serialized = JSON.stringify(verified);
        await verifyState();
        await io.writeUTF8(state, serialized, {
          tmpPath: state + "." + win.crypto.randomUUID(),
          flush: true,
        });
        if ((await io.readUTF8(state)) !== serialized) throw interrupted();
        if (guard) {
          if (catalog.symlink(dir)) throw interrupted();
          await checkPending();
          await io.remove(pending);
        }
        remember(verified, serialized);
      }
      return (
        (create ? msg("Created · ") : msg("Exported · ")) +
        file.split("/").pop()
      );
    } finally {
      if (!moved) {
        if (guard) {
          try {
            // A failed move may still have published the target. Never
            // restore authority in that case, or remove someone else's guard.
            if (!catalog.symlink(dir) && !(await io.exists(file))) {
              await checkPending();
              await io.remove(pending);
            }
          } catch {
            // An unverifiable marker keeps the export paused.
          }
        }
        // A failed exclusive create does not establish ownership. Only
        // remove completed writes whose paths and bytes still match.
        for (const [dest, hash] of created) {
          try {
            const owned = safePath(root, dest, catalog.symlink);
            if ((await io.exists(owned)) && (await fileDigest(owned)) === hash)
              await io.remove(safePath(root, dest, catalog.symlink));
          } catch {
            // Keep changed or unverifiable files and continue other cleanup.
          }
        }
      }
    }
  };
}

// Use an inert HTML document. In the XUL owner document node names are
// lowercase and Turndown silently loses code fences and math whitespace.
async function prepareImport({
  fileDigest,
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
  allowBlank,
  manual,
  previous,
}: Omit<Inputs, "catalog"> & {
  fileDigest: (file: string) => Promise<string>;
  names: Reference[];
  parent: any;
  cite: string;
  root: string;
  path: (relative: string) => string;
  fmt: Format;
  source: string;
  allowBlank: boolean;
  manual: boolean;
  previous?: string;
}) {
  const targets = new Map<string, ImagePlan>();
  const images: { img: HTMLImageElement; child: any }[] = [];
  const recovered = new Map<HTMLAnchorElement, string>();
  const fragments = new Map<number, DocumentFragment>();
  const native = new Map<number, string>();
  // Snapshot all inputs to template selection before rendering mutates
  // them. An excluded child can become selected (and vice versa) without
  // a change to any previously exported key or to its modification date.
  const readInput = async (convert?: (html: string, child: any) => void) => {
    const values = new Map<number, string>();
    const input = await context(parent, z, (html, child) => {
      if (
        values.has(child.id) ||
        ("isNote" in child && !child.isNote()) ||
        ("parentID" in child && child.parentID !== parent.id) ||
        ("libraryID" in child && child.libraryID !== parent.libraryID)
      )
        throw new ExportPaused(msg("Child removed, moved or excluded."));
      values.set(child.id, html);
      convert?.(html, child);
      return "";
    });
    return { input, snapshot: JSON.stringify([input, ...values]) };
  };
  const { input, snapshot } = await readInput((html, child) => {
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
    native.set(child.id, html);
    for (const img of template.content.querySelectorAll("img"))
      images.push({ img, child });
  });
  const { data } = input;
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
    n.note = content ? content + "\n\n" : "";
  }
  const all = data.notes;
  const annotationOwners: Record<string, number[]> = {};
  const ambiguous = () =>
    new ExportPaused(
      msg(
        "Check the Zotero Integration template filters. Include each selected child’s text and its image embeds in the generated area.",
      ),
    );
  function trace(
    participation: "select" | "verify",
    input = { ...data, notes: all },
  ) {
    let result: { rendered: string; ids: number[] } | null;
    try {
      result = JSON.parse(
        render(
          JSON.stringify({
            source,
            data: input,
            previous: manual ? previous : undefined,
            participation,
            annotationOwners,
          }),
        ),
      );
    } catch {
      throw Error(
        msg("Check the Zotero Integration template syntax and output."),
      );
    }
    if (!result || (!result.ids.length && all.length)) throw ambiguous();
    return result;
  }
  // Resolve assets only for children read by the configured template.
  // Even a separate global annotation loop sees only selected owners.
  const selectionInput = {
    ...data,
    notes: all.map((n) => ({ ...n })),
    annotations: [],
  };
  const selected = new Set(trace("select", selectionInput).ids);
  data.notes = all.filter((n) => selected.has(n.id));
  const positions = new Map<string, string>();
  const coordinatePaths = new Map<string, string>();
  const included = images.filter(({ child }) => selected.has(child.id));
  if (included.length) {
    if (!cite || /[\\/:\[\]#|\x00-\x1f]/.test(cite))
      throw Error(msg("A valid citation key is required."));
    const destinations = new Map<string, string>();
    const folders = new Map<number, { folder: string; prefix: string }>();
    const conflict = (relative: string) =>
      new ExportPaused(
        msg(
          "Different images share this filename. Check the PDF and vault image · ",
        ) + relative,
      );
    // Only a previous generated embed can opt an old note into keeping a
    // key-based filename. Never follow a path supplied by Markdown.
    let oldBody = "";
    if (previous && checkedBlocks(previous).size === 2)
      oldBody = region(previous).body;

    for (const { img, child } of included) {
      const ann = img.getAttribute("data-annotation");
      const a = ann ? JSON.parse(decodeURIComponent(ann)) : null;
      const attached = img.getAttribute("data-attachment-key");
      const annotation = input.images.find((im) => im.id === a?.annotationKey);
      if (ann && !annotation)
        throw Error(
          msg("Restore the missing image attachment or annotation in Zotero."),
        );
      if (
        annotation &&
        (!/\/items\/[A-Z0-9]{8}$/.test(a.attachmentURI) ||
          !a.attachmentURI.endsWith("/items/" + annotation.pdf))
      )
        throw Error(msg("Incomplete annotation link."));
      // A saved child can contain an older crop of a moved annotation.
      // Use its attachment only for images pasted directly into the note.
      let from = annotation?.cache,
        name = annotation?.id;
      if (!annotation && attached) {
        const attachment = await z.Items.getByLibraryAndKeyAsync(
          parent.libraryID,
          attached,
        );
        if (
          attachment?.parentID === child.id &&
          !attachment.deleted &&
          attachment.isFileAttachment()
        ) {
          from = await attachment.getFilePathAsync();
          name = attached;
        }
      }
      const ext = from && /\.(png|jpe?g|gif|webp|avif)$/i.exec(from)?.[1];
      if (!from || !name || !ext || !/^[A-Z0-9]{8}$/.test(name))
        throw Error(
          msg("Restore the missing image attachment or annotation in Zotero."),
        );
      const index = annotation?.attachment ?? -1;
      let layout = folders.get(index);
      if (!layout) {
        const fields = {
          ...data.attachments[index],
          ...data,
          itemKey: parent.key,
          citationKey: cite,
          annotations: [],
        };
        layout = {
          folder: await destination("images", fmt, fields, render, path, io),
          prefix: annotation ? imageBaseName(fmt, fields, render) : "",
        };
        folders.set(index, layout);
      }
      const keyPath = layout.folder + "/" + name + "." + ext;
      let relative = keyPath;
      if (annotation) {
        const position = await annotation.position();
        positions.set(name, position);
        relative =
          layout.folder + "/" + annotationName(layout.prefix, position, ext);
        coordinatePaths.set(name, relative);
        const canonical = relative.normalize().toLowerCase();
        const owner = destinations.get(canonical);
        if (owner && owner !== name) throw conflict(relative);
        destinations.set(canonical, name);
        if (
          oldBody.includes("![[" + keyPath + "]]") &&
          !oldBody.includes("![[" + relative + "]]") &&
          (await io.exists(path(keyPath)))
        )
          relative = keyPath;
      }
      const target = path(relative);
      const reused = await io.exists(target);
      if ((!reused || annotation) && !(await io.exists(from)))
        throw Error(
          msg("Missing image · ") +
            name +
            msg(". Download the attachment or restore the cache."),
        );
      const hash = await fileDigest(reused ? target : from);
      if (annotation && reused && (await fileDigest(from)) !== hash)
        throw conflict(relative);
      const prior = targets.get(target);
      if (prior && prior.hash !== hash) throw conflict(relative);
      targets.set(target, {
        hash,
        from: reused ? undefined : from,
        reusedSource: annotation && reused ? from : undefined,
      });
      if (annotation) {
        (annotationOwners[name] ??= []).push(child.id);
        if (!prior) data.annotations.push(imageReference(name, relative));
      } else img.setAttribute("data-live-image", relative);
    }
  }
  for (const n of data.notes) {
    if (included.some(({ child }) => child.id === n.id)) {
      const content = toMarkdown(fragments.get(n.id)!);
      n.note = content ? content + "\n\n" : "";
    }
    if (!n.note.trim() && !allowBlank)
      throw new ExportPaused(msg("Empty child note. Restore its content."));
  }
  const { rendered, ids } = trace("verify");
  if (ids.length !== selected.size || ids.some((id) => !selected.has(id)))
    throw ambiguous();
  return {
    rendered,
    fragments,
    native,
    coordinatePaths,
    async verifyInput() {
      const latest = await readInput();
      for (const image of latest.input.images)
        if (
          positions.has(image.id) &&
          (await image.position()) !== positions.get(image.id)
        )
          throw new ExportPaused(
            msg("File or editor changed. Review and retry."),
          );
      if (latest.snapshot !== snapshot)
        throw new ExportPaused(
          msg("File or editor changed. Review and retry."),
        );
      const fresh = trace("select", selectionInput).ids;
      if (
        fresh.length !== selected.size ||
        fresh.some((id) => !selected.has(id))
      )
        throw ambiguous();
    },
    renderSingle(input: typeof data) {
      if (all.length !== 1 || selected.size !== 1 || input.notes.length !== 1)
        throw ambiguous();
      const initial = trace("select", { ...input, annotations: [] });
      const checked = trace("verify", input);
      for (const pass of [initial, checked])
        if (pass.ids.length !== 1 || !selected.has(pass.ids[0]))
          throw ambiguous();
      return checked.rendered;
    },
    data,
    targets,
    ids: all.map((n) => n.id),
    keys: data.notes.filter((n) => n.note.trim()).map((n) => n.key),
  };
}
