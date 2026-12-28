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
  imageBaseNameTemplate?: unknown;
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

// Zotero Integration cleans the directory and the final filename stem
// separately, preserving the extension. Never normalize path traversal.
function imagePart(value: string) {
  return value
    .replace(/\s*[*?]+\s*/g, " ")
    .trim()
    .replace(/\s*[:"<>|]+\s*/g, " - ")
    .trim();
}

function imageStem(value: string) {
  const dot = value.lastIndexOf(".");
  return dot > 0
    ? imagePart(value.slice(0, dot)) + value.slice(dot)
    : imagePart(value);
}

export function imageBaseName(
  format: Format,
  data: unknown,
  render: (json: string) => string,
) {
  const source = format.imageBaseNameTemplate;
  if (source == null || source === "") return "image";
  try {
    const raw = required(
      render(JSON.stringify({ source: required(source), data, strict: true })),
    );
    const name = required(imageStem(raw));
    if (/^[.]|[\\/:\[\]#|]|\{\{|\{%|\{#|\}\}|%\}|#\}/.test(name)) throw Error();
    return name;
  } catch {
    throw Error(
      msg(
        "Check Image Base Name in Zotero Integration. Use a filename prefix without folders.",
      ),
    );
  }
}

export function annotationName(prefix: string, raw: string, extension: string) {
  try {
    const { pageIndex, rects } = JSON.parse(raw);
    if (
      !Number.isSafeInteger(pageIndex) ||
      pageIndex < 0 ||
      !Number.isSafeInteger(pageIndex + 1) ||
      !Array.isArray(rects) ||
      !Array.isArray(rects[0])
    )
      throw Error();
    const [x, y] = rects[0];
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error();
    // Zotero Integration 3.2.1 assigns page only for a truthy pageIndex.
    // Its first-page filename literally contains "undefined".
    const page = pageIndex === 0 ? "undefined" : pageIndex + 1;
    return `${prefix}-${page}-x${Math.round(x)}-y${Math.round(y)}.${extension}`;
  } catch {
    throw Error(msg("Check the image annotation position in the Zotero PDF."));
  }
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
    let relative = images ? result.replace(/\/$/, "") : result;
    if (
      relative
        .split("/")
        .some((part) => !part.trim() || part.trim().startsWith(".")) ||
      (images && /[\[\]#]|^[A-Za-z]:\//.test(relative)) ||
      /\{\{|\{%|\{#|\}\}|%\}|#\}/.test(relative)
    )
      throw Error();
    if (images) {
      const split = relative.lastIndexOf("/");
      const dir = relative.slice(0, split + 1);
      const name = relative.slice(split + 1);
      // A directory with intentional outer spaces must not be redirected.
      if (relative.trim() === relative) {
        relative = imagePart(dir) + imageStem(name);
        if (relative.endsWith("/") || /[|]/.test(relative)) throw Error();
      }
    }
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
