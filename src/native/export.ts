import { msg } from "./locale";
import { configFile } from "../core/integration";
import { citation } from "../core/locator";
import { toMarkdown } from "../core/markdown";
import { retained } from "../core/persist";
import { context, loadItem } from "../core/zotero-data";
import {
  type CatalogIO,
  type Catalog,
  config,
  safePath,
  choose,
  record,
} from "./catalog";

export function region(text: string) {
  const names = [...retained(text).keys()];
  const markers = names.flatMap((name) => ["%% begin " + name + " %%", "%% end " + name + " %%"]);
  const positions = markers.map((s) => text.indexOf(s));
  if (
    names.length !== 2 ||
    positions.some(
      (p, i) =>
        p < 0 ||
        p !== text.lastIndexOf(markers[i]) ||
        (i > 0 && positions[i - 1] >= p),
    ) ||
    text.match(/%%\s*(?:begin|end)\s+/gi)?.length !== 4
  )
    throw Error(
      msg("Check both protected block names and their order."),
    );
  const a = positions[1] + markers[1].length,
    b = positions[2];
  return {
    names,
    before: text.slice(0, a),
    body: text.slice(a, b),
    after: text.slice(b),
  };
}
type Base = { hash: string; children: string[] };
export function plan(
  text: string,
  rendered: string,
  hash: string,
  base: Base | undefined,
  children: string[],
  write: boolean,
) {
  const { names, before, body, after } = region(text);
  const proposed = region(rendered);
  if (names.some((name, i) => name !== proposed.names[i]))
    throw Error(msg("Check both protected block names and their order."));
  const next = proposed.body;
  const norm = (s: string) =>
    s.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
  if (Boolean(children.length) !== Boolean(norm(next)))
    throw Error(msg("Empty or inconsistent template output."));
  if (norm(next) === norm(body)) return text;
  if (!base || base.hash !== hash)
    throw Error(
      base
        ? msg("External edit in import area.")
        : msg("Import area differs. No verified baseline."),
    );
  if (!children.length || base.children.some((k) => !children.includes(k)))
    throw Error(msg("Child removed, moved or excluded."));
  if (!write) throw Error(msg("Changes pending the next native save."));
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
    options: { mode: "create"; flush: true } | { tmpPath: string },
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
  move(source: string, dest: string): Promise<void>;
  remove(path: string, options?: { ignoreAbsent: true }): Promise<void>;
}
type Inputs = {
  z: any;
  io: Disk;
  win: any;
  catalog: Catalog;
  render: (s: string) => string;
  busy: (p: string) => boolean;
};
export function exporter({ z, io, win, catalog, render, busy }: Inputs) {
  const memory = new Map<string, Base>();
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
  return async (
    parent: any,
    write: boolean,
    valid: () => boolean,
    preview: (s: string) => void,
  ) => {
    const c = config(z),
      root = c.root;
    if (!root) throw Error(msg("Choose a vault in Settings."));
    const path = (r: string, plugin = false) =>
      safePath(root, root + "/" + r, catalog.symlink, plugin);
    const lib = z.Libraries.get(parent.libraryID);
    if (
      parent.deleted ||
      !parent.isRegularItem() ||
      !["user", "group"].includes(lib.libraryType)
    )
      throw Error(msg("Parent unavailable."));
    await loadItem(parent, "itemData");
    const id =
      (lib.libraryType === "group" ? "groups/" + lib.groupID : "library") +
      "/" +
      parent.key;
    const cite = citation(parent, z.BetterBibTeX);
    const match = await catalog.match(c, id, cite);
    if (!valid()) return "";
    if (match.fallback) {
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
              throw Error(msg("Duplicate citation key. Add Open in Zotero."));
          }
        }
      }
    }
    const file = match.path;
    const initial = await io.read(safePath(root, file, catalog.symlink)),
      text = decode(initial),
      { body } = region(text);
    // Revalidate the bytes actually being spliced. The file may have changed since discovery.
    if (choose([record(c, file, text)], id, cite).fallback !== match.fallback)
      throw Error(msg("File or editor changed. Review and retry."));
    const key =
      parent.libraryID +
      "-" +
      parent.key +
      "-" +
      (await digest(JSON.stringify([root, file, id])));
    const state = dir + "/" + key + ".json";
    if (catalog.symlink(dir) || catalog.symlink(state))
      throw Error("Unsafe backup path.");
    const base =
      memory.get(key) ??
      ((await io.exists(state))
        ? JSON.parse(await io.readUTF8(state))
        : undefined);
    const connector = path(configFile, true);
    const fmt = (await io.exists(connector))
      ? JSON.parse(await io.readUTF8(connector)).exportFormats?.[0]
      : undefined;
    if (!fmt?.templatePath)
      throw Error(
        msg("Set the first export template in Zotero Integration."),
      );
    const source = await io.readUTF8(path(fmt.templatePath));
    const { rendered, proposed, keys, copies, targets } = await prepareImport(
      { z, win, render },
      parent,
      cite,
      root,
      path,
      fmt,
      source,
      !write && !body.trim(),
      io,
    );
    preview(proposed);

    const result = plan(text, rendered, await digest(body), base, keys, write);
    const verified = {
      hash: await digest(region(result).body),
      children: keys,
    };
    if (!valid()) return "";
    if (result === text) {
      if (copies.size) throw Error(msg("Restore missing vault images."));
      memory.set(key, verified);
      return msg("Verified · ") + file.split("/").pop();
    }
    // Stage referenced assets only after the baseline check. Keep the verified
    // preimage outside the vault and reread the whole file before replacement.
    const original = await digest(initial);
    const check = async () => {
      for (const t of targets)
        if (
          !copies.has(t) &&
          !(await io.exists(safePath(root, t, catalog.symlink)))
        )
          throw Error(msg("Restore missing vault images."));
      if (
        !valid() ||
        config(z).root !== root ||
        busy(file) ||
        parent.deleted ||
        (await digest(await io.read(safePath(root, file, catalog.symlink)))) !==
          original
      )
        throw Error(msg("File or editor changed. Review and retry."));
    };
    await check();
    const backup = dir + "/" + key + "-" + original + ".md";
    if (catalog.symlink(backup) || catalog.symlink(dir))
      throw Error("Unsafe backup path.");
    await io.makeDirectory(dir, { ignoreExisting: true });
    if (!(await io.exists(backup)))
      await io.write(backup, initial, { mode: "create", flush: true });
    if ((await digest(await io.read(backup))) !== original)
      throw Error(msg("Backup verification failed."));
    const temp = file + ".zon-tmp-" + win.crypto.randomUUID();
    const created = new Map<string, string>();
    let moved = false,
      staged = false;
    try {
      for (const [to, from] of copies) {
        await io.makeDirectory(
          safePath(root, to, catalog.symlink).slice(0, to.lastIndexOf("/")),
          { createAncestors: true, ignoreExisting: true },
        );
        const imageHash = await digest(await io.read(from));
        await io.copy(from, safePath(root, to, catalog.symlink), {
          noOverwrite: true,
        });
        created.set(to, imageHash);
        if (
          (await digest(await io.read(safePath(root, to, catalog.symlink)))) !==
          imageHash
        )
          throw Error(msg("File or editor changed. Review and retry."));
        copies.delete(to);
      }
      await io.writeUTF8(safePath(root, temp, catalog.symlink), result, {
        mode: "create",
        flush: true,
      });
      staged = true;
      await check();
      if (!valid() || busy(file) || parent.deleted)
        throw Error(msg("Export cancelled."));
      await io.move(
        safePath(root, temp, catalog.symlink),
        safePath(root, file, catalog.symlink),
      );
      moved = true;
      memory.set(key, verified);
      await io.writeUTF8(state, JSON.stringify(verified), {
        tmpPath: state + "." + win.crypto.randomUUID(),
      });
      return msg("Exported · ") + file.split("/").pop();
    } finally {
      if (!moved) {
        if (staged)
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
      }
    }
  };
}

// Use an inert HTML document. In the XUL owner document node names are
// lowercase and Turndown silently loses code fences and math whitespace.
async function prepareImport(
  { z, win, render }: Pick<Inputs, "z" | "win" | "render">,
  parent: any,
  cite: string,
  root: string,
  path: (relative: string) => string,
  fmt: { imageOutputPathTemplate: string },
  source: string,
  allowBlank: boolean,
  io: Inputs["io"],
) {
  const copies = new Map<string, string>();
  const targets = new Set<string>();
  const images: { img: HTMLImageElement; child: any }[] = [];
  const fragments = new Map<number, DocumentFragment>();
  const input = await context(parent, z, (html, child) => {
    const template = win.document.implementation
      .createHTMLDocument("")
      .createElement("template");
    template.innerHTML = html;
    fragments.set(child.id, template.content);
    for (const img of template.content.querySelectorAll("img"))
      images.push({ img, child });
    return "";
  });
  const { data } = input;
  const expand = (source: string) => render(JSON.stringify({ source, data }));
  if (images.length) {
    if (!cite || /[\\/:\[\]#|]/.test(cite) || !fmt.imageOutputPathTemplate)
      throw Error(msg("Check the image folder and citation key."));
    const folder = expand(fmt.imageOutputPathTemplate)
      .trim()
      .replace(/\/+$/, "");
    if (/[\[\]#|]/.test(folder)) throw Error(msg("Invalid image folder."));
    for (const { img, child } of images) {
      const ann = img.getAttribute("data-annotation");
      const a = ann ? JSON.parse(decodeURIComponent(ann)) : null;
      const attached = img.getAttribute("data-attachment-key");
      const annotation = input.images.find((im) => im.id === a?.annotationKey);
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
      targets.add(target);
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
    const content = toMarkdown(fragments.get(n.id)!);
    if (!content.trim() && allowBlank) continue;
    if (!content.trim())
      throw Error(msg("Empty child note. Restore its content."));
    n.note = content + "\n\n";
  }
  const rendered = expand(source),
    proposed = region(rendered).body;
  for (const image of data.annotations)
    if (!proposed.includes("![[" + image.imageRelativePath + "]]"))
      throw Error(msg("Template dropped an annotation image."));
  for (const target of targets)
    if (!proposed.includes("![[" + target.slice(root.length + 1) + "]]"))
      throw Error(msg("Template dropped an attachment."));
  return {
    rendered,
    proposed,
    copies,
    targets,
    keys: data.notes.filter((n) => n.note.trim()).map((n) => n.key),
  };
}
