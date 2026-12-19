import { configFile } from "../core/integration";
import { msg } from "./locale";
import type { CatalogIO } from "./catalog";

type PathIO = Pick<CatalogIO, "readUTF8" | "stat"> & {
  exists(path: string): Promise<boolean>;
};

type Path = (relative: string, plugin?: boolean) => string;
export type Format = {
  templatePath?: unknown;
  outputPathTemplate?: unknown;
  imageOutputPathTemplate?: unknown;
};

function required(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x1f]/.test(value))
    throw Error();
  return value;
}

// Use the same first format for all operations, even if a later format
// happens to have fields that are missing from the first one.
export async function readFormat(io: PathIO, path: Path) {
  const read = async (relative: string, plugin = false) => {
    const file = path(relative, plugin);
    if ((await io.stat(file)).type !== "regular") throw Error();
    return io.readUTF8(path(relative, plugin));
  };
  function firstFormat(text: string): Format {
    const formats = JSON.parse(text)?.exportFormats;
    if (!Array.isArray(formats)) throw Error();
    const first = formats[0];
    if (!first || typeof first !== "object" || Array.isArray(first))
      throw Error();
    return first;
  }
  let raw: string, format: Format;
  try {
    raw = await read(configFile, true);
    format = firstFormat(raw);
  } catch {
    throw Error(
      msg(
        "Set up the first export format in Zotero Integration in the selected vault.",
      ),
    );
  }

  let template: string, source: string;
  try {
    template = required(format.templatePath);
    source = await read(template);
    if (!source.trim() || /[\0\uFFFD]/.test(source)) throw Error();
  } catch {
    throw Error(
      msg(
        "Choose a readable, nonempty template file inside the vault in Zotero Integration.",
      ),
    );
  }
  return {
    format,
    source,
    template: path(template),
    async verify() {
      try {
        const latest = await read(configFile, true);
        // Consent covers the same first format as the persisted digest.
        // Return exact equality separately for the in-flight writer.
        if (
          (latest === raw ||
            JSON.stringify(firstFormat(latest)) === JSON.stringify(format)) &&
          (await read(template)) === source
        )
          return latest === raw;
      } catch {
        // A missing, unreadable or redirected source invalidates the plan too.
      }
      throw Error(
        msg("Export settings or template changed. Review and retry."),
      );
    },
  };
}

// Validate both the rendered relative path and any existing ancestors.
// A file where a directory is needed must stop the entire export before
// even the first directory or backup is created.
export async function destination(
  kind: "note" | "images",
  format: Format,
  data: unknown,
  render: (json: string) => string,
  path: Path,
  io: PathIO,
) {
  const images = kind === "images";
  try {
    const source = required(
      images ? format.imageOutputPathTemplate : format.outputPathTemplate,
    );
    const result = required(
      render(JSON.stringify({ source, data, strict: true })),
    );
    const relative = images ? result.replace(/\/$/, "") : result;
    if (
      relative
        .split("/")
        .some((part) => !part.trim() || part.trim().startsWith(".")) ||
      (images && /[\[\]#|]/.test(relative)) ||
      /\{\{|\{%|\{#|\}\}|%\}|#\}/.test(relative)
    )
      throw Error();
    const target =
      images || /\.md$/i.test(relative) ? relative : relative + ".md";
    // Check traversal and symlinks on the actual path before any IO.
    await checkFolders(io, path(target), images);
    return target;
  } catch {
    throw Error(
      images
        ? msg(
            "Check the image folder in Zotero Integration. Use a safe vault-relative folder.",
          )
        : msg(
            "Check the output path in Zotero Integration. Use a safe vault-relative filename.",
          ),
    );
  }
}

// Check the path again after confirmation and during staging. Missing
// directories can be created, but an existing non-directory blocks the plan.
export async function checkFolders(
  io: PathIO,
  target: string,
  directory = false,
) {
  const parts = target.split("/");
  if (!directory) parts.pop();
  let current = "";
  for (const part of parts.slice(1)) {
    current += "/" + part;
    if (
      (await io.exists(current)) &&
      (await io.stat(current)).type !== "directory"
    )
      throw Error(msg("File or editor changed. Review and retry."));
  }
}
