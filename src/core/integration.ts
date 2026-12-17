import { parse } from "yaml";
import { finish } from "./persist";
import type { context } from "./zotero-data";
import type { Request } from "./template";
import type { Vault } from "./locator";

export const configFile =
  ".obsidian/plugins/obsidian-zotero-desktop-connector/data.json";
type IO = {
  exists(path: string): Promise<boolean>;
  readUTF8(path: string): Promise<string>;
  makeDirectory(
    path: string,
    options: { createAncestors: boolean; ignoreExisting: boolean },
  ): Promise<void>;
  writeUTF8(
    path: string,
    text: string,
    options: { mode: "create" },
  ): Promise<unknown>;
  move(from: string, to: string, options: { noOverwrite: true }): Promise<void>;
  remove(path: string, options: { ignoreAbsent: true }): Promise<void>;
  copy(from: string, to: string, options: { noOverwrite: true }): Promise<void>;
};
type Input = Awaited<ReturnType<typeof context>>;
function parent(path: string) {
  return path.slice(0, path.lastIndexOf("/"));
}
// The connector template places unescaped metadata inside double quotes.
// Repair only invalid, single-line quoted scalars (e.g. a title with quotes).
// Refuse any remaining YAML error before creating images or touching the note.
function validateFrontmatter(text: string) {
  const front = /^---\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (front?.index !== 0) return text;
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
const mkdir = { createAncestors: true, ignoreExisting: true };

export class Integration {
  constructor(
    private vault: Vault,
    private io: IO,
    private render: (json: string) => string,
    private symlink: (path: string) => boolean,
  ) {}
  private path(relative: string) {
    let full = this.vault.config.root;
    if (!full || /[\\:\x00-\x1f]/.test(relative))
      throw Error("Invalid vault path");
    for (const part of relative.split("/")) {
      if (!part.trim() || part.startsWith("."))
        throw Error("Unsafe template path: " + relative);
      full += "/" + part;
      if (this.symlink(full))
        throw Error("Template paths cannot follow symlinks: " + relative);
    }
    return full;
  }
  async format() {
    const path = this.vault.config.root + "/" + configFile;
    const formats = (await this.io.exists(path))
      ? JSON.parse(await this.io.readUTF8(path))?.exportFormats
      : undefined;
    const format = Array.isArray(formats) ? formats[0] : undefined;
    if (!format || typeof format.templatePath !== "string" || !format.templatePath.trim())
      throw Error("Configure the first Zotero Integration export template.");
    return format;
  }
  private expand(source: string, data: Input["data"], previous?: string) {
    const request: Request = { source, data, previous };
    return this.render(JSON.stringify(request));
  }
  async prepare({ data, images }: Input, previous?: string) {
    if (!data.citekey || /[\\/:\x00-\x1f]/.test(data.citekey))
      throw Error("A valid citation key is required.");
    const format = await this.format();
    let path = "";
    if (previous === undefined) {
      if (typeof format.outputPathTemplate !== "string" || !format.outputPathTemplate.trim())
        throw Error("Configure the Zotero Integration output path.");
      const output = this.expand(format.outputPathTemplate, data).trim();
      if (!output || output.endsWith("/")) throw Error("Invalid output path.");
      path = this.path(/\.md$/i.test(output) ? output : output + ".md");
    }
    if (previous === undefined && (await this.io.exists(path))) return { path };
    const source = await this.io.readUTF8(this.path(format.templatePath));
    if (!source?.trim())
      throw Error("Missing or empty template: " + format.templatePath);
    const copies: { from: string; to: string }[] = [];
    data = { ...data, annotations: [] };
    if (images.length) {
      if (typeof format.imageOutputPathTemplate !== "string" || !format.imageOutputPathTemplate.trim())
        throw Error("Configure the Zotero Integration image folder.");
      const folder = this.expand(format.imageOutputPathTemplate, data)
        .trim()
        .replace(/\/+$/, "");
      for (const { id, cache } of images) {
        const relative = folder + "/" + id + ".png";
        const target = this.path(relative);
        if (!(await this.io.exists(target))) {
          if (!(await this.io.exists(cache))) continue;
          copies.push({ from: cache, to: target });
        }
        data.annotations.push({
          type: "image",
          id,
          imageRelativePath: relative,
        });
      }
    }
    const text = validateFrontmatter(
      finish(this.expand(source, data, previous), previous),
    );
    return {
      path,
      text,
      exportImages: async () => {
        for (const { from, to } of copies) {
          await this.io.makeDirectory(parent(to), mkdir);
          try {
            await this.io.copy(from, to, { noOverwrite: true });
          } catch (error) {
            if (!(await this.io.exists(to))) throw error;
          }
        }
        for (const a of data.annotations)
          this.vault.register(this.path(a.imageRelativePath));
      },
    };
  }
  async create(input: Input, itemKey: string) {
    const result = await this.prepare(input);
    const { path } = result;
    let created = false;
    if (result.text !== undefined) {
      await result.exportImages();
      await this.io.makeDirectory(parent(path), mkdir);
      const tmp =
        path +
        ".zon-tmp-" +
        Date.now() +
        "-" +
        Math.random().toString(36).slice(2);
      await this.io.writeUTF8(tmp, result.text, { mode: "create" });
      try {
        await this.io.move(tmp, path, { noOverwrite: true });
        created = true;
      } catch (error) {
        if (!(await this.io.exists(path))) throw error;
      } finally {
        if (!created) await this.io.remove(tmp, { ignoreAbsent: true });
      }
    }
    this.vault.register(path, input.data.citekey, itemKey);
    return { path, created };
  }
}
