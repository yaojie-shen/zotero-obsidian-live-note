import { localLink, nativeLink, wikiText } from "./links";
import { msg } from "./locale";
import { configFile, fullNote } from "../core/integration";
import { citation, obsidianURI } from "../core/locator";
import { toMarkdown } from "../core/markdown";
import { retained, checkSync } from "../core/persist";
import { context, loadItem } from "../core/zotero-data";
import {
  type CatalogIO,
  type Reference,
  type Catalog,
  config,
  safePath,
  choose,
  record,
  NoMatch,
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
  move(
    source: string,
    dest: string,
    options?: { noOverwrite: true },
  ): Promise<void>;
  remove(path: string, options?: { ignoreAbsent: true }): Promise<void>;
}
type Inputs = {
  z: any;
  io: Disk;
  win: any;
  catalog: Catalog;
  render: (s: string) => string;
};
export type Command = "open" | "create" | "refresh";
export function exporter({ z, io, win, catalog, render }: Inputs) {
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
    action: "check" | "save" | Command,
    valid: () => boolean,
    preview?: (s: string) => void,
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
    const create = action === "create";
    const manual = create || action === "refresh";
    const names: Reference[] = [];
    const match = await catalog.match(c, id, cite, names).catch((e) => {
      if (create && e instanceof NoMatch) return undefined;
      throw e;
    });
    if (create && match)
      throw Error(msg("A matching note already exists. Use Open in Obsidian."));
    if (manual && (!cite || /[\\/:\x00-\x1f]/.test(cite)))
      throw Error(msg("A valid citation key is required."));
    const current = () =>
      valid() &&
      !parent.deleted &&
      config(z).root === root &&
      citation(parent, z.BetterBibTeX) === cite;

    if (!valid()) return "";
    if (match?.fallback || create) {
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
      choose([record(c, match!.path, text)], id, cite).fallback !==
        match!.fallback
    )
      throw Error(msg("File or editor changed. Review and retry."));
    if (action === "refresh") checkSync(text!);
    const connector = path(configFile, true);
    const configured = await io.exists(connector);
    const format = configured
      ? JSON.parse(await io.readUTF8(connector)).exportFormats?.[0]
      : undefined;
    const fmt = format;
    if (!fmt?.templatePath)
      throw Error(
        msg("Set the first export template in Zotero Integration."),
      );
    const source = await io.readUTF8(path(fmt.templatePath));
    if (!source.trim()) throw Error(msg("Empty template."));
    const { rendered, keys, copies, targets, data } = await prepareImport({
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
      allowBlank: action === "check" && !region(text!).body.trim(),
      manual,
      previous: text,
    });
    let file = match?.path;
    if (!file) {
      if (typeof fmt.outputPathTemplate !== "string" || !fmt.outputPathTemplate.trim()) throw Error(msg("Set the output path in Zotero Integration."));
      const output = render(
        JSON.stringify({ source: fmt.outputPathTemplate, data }),
      ).trim();
      file = path(/\.md$/i.test(output) ? output : output + ".md");
      if (await io.exists(file))
        throw Error(msg("Output file already exists."));
    }
    const key =
      parent.libraryID +
      "-" +
      parent.key +
      "-" +
      (await digest(JSON.stringify([root, file, id])));
    const state = dir + "/" + key + ".json";
    if (catalog.symlink(dir) || catalog.symlink(state))
      throw Error("Unsafe backup path.");
    const base: Base | undefined =
      memory.get(key) ??
      ((await io.exists(state))
        ? JSON.parse(await io.readUTF8(state))
        : undefined);
    let result: string;
    if (manual) {
      // A previous successful export still protects against an edited import or a removed child.
      if (text !== undefined && base)
        plan(text, rendered, await digest(region(text).body), base, keys, true);
      result = fullNote(rendered, text);
      if (!result.trim())
        throw Error(msg("Empty or inconsistent template output."));
    } else {
      preview?.(region(rendered).body);
      result = plan(
        text!,
        rendered,
        await digest(region(text!).body),
        base,
        keys,
        action === "save",
      );
    }
    let verified: Base | undefined;
    // Manual-only templates can contain additional persist blocks. Never
    // issue an automatic export baseline for those custom layouts.
    const blocks = manual ? retained(result) : undefined;
    if (
      !blocks ||
      blocks.size === 2
    ) {
      const body = region(result).body;
      if (manual) plan(result, rendered, "", undefined, keys, false);
      verified = { hash: await digest(body), children: keys };
    }
    if (!current()) return "";
    if (result === text) {
      if (copies.size) throw Error(msg("Restore missing vault images."));
      if (verified) memory.set(key, verified);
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
    const check = async () => {
      for (const t of targets)
        if (
          !copies.has(t) &&
          !(await io.exists(safePath(root, t, catalog.symlink)))
        )
          throw Error(msg("Restore missing vault images."));
      const target = safePath(root, file, catalog.symlink);
      if (
        !current() ||
        (create
          ? await io.exists(target)
          : (await digest(await io.read(target))) !== original)
      )
        throw Error(msg("File or editor changed. Review and retry."));
    };
    await check();
    if (initial) {
      const backup = dir + "/" + key + "-" + original + ".md";
      if (catalog.symlink(backup) || catalog.symlink(dir))
        throw Error("Unsafe backup path.");
      await io.makeDirectory(dir, { ignoreExisting: true });
      if (!(await io.exists(backup)))
        await io.write(backup, initial, { mode: "create", flush: true });
      if ((await digest(await io.read(backup))) !== original)
        throw Error(msg("Backup verification failed."));
    } else {
      await io.makeDirectory(file.slice(0, file.lastIndexOf("/")), {
        createAncestors: true,
        ignoreExisting: true,
      });
    }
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
      if (!current()) throw Error(msg("Export cancelled."));
      await io.move(
        safePath(root, temp, catalog.symlink),
        safePath(root, file, catalog.symlink),
        create ? { noOverwrite: true } : undefined,
      );
      moved = true;
      if (create) catalog.invalidateLinks();
      if (verified) {
        memory.set(key, verified);
        if (!create)
          await io.writeUTF8(state, JSON.stringify(verified), {
            tmpPath: state + "." + win.crypto.randomUUID(),
          });
      }
      return (
        (create ? msg("Created · ") : msg("Exported · ")) +
        file.split("/").pop()
      );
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
  allowBlank,
  manual,
  previous,
}: Omit<Inputs, "catalog"> & {
  names: Reference[];
  parent: any;
  cite: string;
  root: string;
  path: (relative: string) => string;
  fmt: { imageOutputPathTemplate: string };
  source: string;
  allowBlank: boolean;
  manual: boolean;
  previous?: string;
}) {
  const copies = new Map<string, string>();
  const targets = new Set<string>();
  const images: { img: HTMLImageElement; child: any }[] = [];
  const recovered = new Map<HTMLAnchorElement, string>();
  const fragments = new Map<number, DocumentFragment>();
  const input = await context(parent, z, (html, child) => {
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
    if (!content.trim() && allowBlank) continue;
    if (!content.trim())
      throw Error(msg("Empty child note. Restore its content."));
    n.note = content + "\n\n";
  }
  const rendered = render(
    JSON.stringify({ source, data, previous: manual ? previous : undefined }),
  );
  const proposed =
    manual && retained(rendered).size !== 2 ? rendered : region(rendered).body;
  for (const image of data.annotations)
    if (!proposed.includes("![[" + image.imageRelativePath + "]]"))
      throw Error(msg("Template dropped an annotation image."));
  for (const target of targets)
    if (!proposed.includes("![[" + target.slice(root.length + 1) + "]]"))
      throw Error(msg("Template dropped an attachment."));
  return {
    rendered,
    data,
    copies,
    targets,
    keys: data.notes.filter((n) => n.note.trim()).map((n) => n.key),
  };
}
