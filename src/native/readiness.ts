import {
  catalog,
  config,
  optionsKey,
  safePath,
  type CatalogIO,
} from "./catalog";
import { region } from "./export";
import { readFormat } from "./format";
import { msg } from "./locale";

type IO = CatalogIO & { exists(path: string): Promise<boolean> };
type Render = (json: string) => string;

export function matching(z: any) {
  try {
    const { vault, file, ...rules } = config(z, true);
    // URI launch preferences do not affect export matching.
    return optionsKey({ ...rules, vault: "", file: false });
  } catch {
    return undefined;
  }
}

// Exercise selection and the real participation checks in the same sandbox as
// export. A sample cannot prove arbitrary filters, item matches or image paths.
function probe(source: string, render: Render) {
  try {
    const nonce = crypto.randomUUID().replace(/\D/g, "");
    const data = {
      title: "Example",
      itemType: "journalArticle",
      citekey: "example",
      date: "2024-01-01",
      desktopURI: "zotero://select/library/items/ABCD1234",
      tags: [],
      annotations: [],
      attachments: [],
      relations: [],
      creators: [],
      authors: "",
      notes: [
        {
          id: 1,
          key: "NOTE1234",
          dateModified: "2024-01-01 00:00:00",
          tags: [],
          note: nonce + "\n\n",
        },
      ],
    };
    for (const participation of ["select", "verify"]) {
      const result = JSON.parse(
        render(
          JSON.stringify({
            source,
            data,
            participation,
            probe: participation === "select",
          }),
        ),
      );
      if (
        result?.ids?.length !== 1 ||
        result.ids[0] !== 1 ||
        !region(result.rendered).body.includes(nonce)
      )
        throw Error();
    }
  } catch {
    throw Error(
      msg(
        "Use a single-file template that renders sample child text between two distinct persist blocks. Check syntax and filters.",
      ),
    );
  }
}

export async function readiness(z: any, io: IO, render: Render) {
  const { root } = config(z);
  if (!root) throw Error(msg("Choose a vault in Settings."));
  const rules = matching(z);
  if (!rules)
    throw Error(
      msg(
        "Check the MarkDB filename filter, matching strategy and key settings.",
      ),
    );
  const { symlink } = catalog(z, io);
  const path = (relative: string, plugin = false) =>
    safePath(root, root + "/" + relative, symlink, plugin);
  if (
    !["read", "write", "writeUTF8", "makeDirectory", "move", "remove"].every(
      (k) => typeof Reflect.get(io, k) === "function",
    ) ||
    typeof render !== "function" ||
    typeof crypto?.subtle?.digest !== "function" ||
    typeof TextEncoder !== "function"
  )
    throw Error(
      msg("Check your Zotero version and reinstall Obsidian Live Note."),
    );
  const profile = z.Profile?.dir;
  const backup = profile + "/obsidian-live";
  async function access() {
    try {
      path("check");
      const stat = await io.stat(root);
      const file = z.File.pathToFile(root);
      if (stat.type !== "directory" || !file.isReadable() || !file.isWritable())
        throw Error();
      return stat.creationTime;
    } catch {
      throw Error(
        msg("Choose a readable, writable vault folder without symbolic links."),
      );
    }
  }
  async function backups() {
    try {
      const dir = (await io.exists(backup)) ? backup : profile;
      const file = z.File.pathToFile(dir);
      if (
        !profile ||
        profile !== z.Profile.dir ||
        symlink(backup) ||
        (await io.stat(dir)).type !== "directory" ||
        !file.isReadable() ||
        !file.isWritable()
      )
        throw Error();
    } catch {
      throw Error(
        msg(
          "Check read and write access to the Zotero profile and its obsidian-live folder.",
        ),
      );
    }
  }
  const created = await access();
  try {
    await io.getChildren(root);
  } catch {
    throw Error(msg("Check the selected vault folder and read permissions."));
  }
  await backups();
  const settings = await readFormat(io, path);
  const { template, source, format } = settings;
  probe(source, render);
  const bytes = new TextEncoder().encode(
    JSON.stringify([rules, created, template, source, format]),
  );
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const binding =
    "v1:" +
    Array.from(new Uint8Array(hash), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
  async function verify(plan?: Awaited<ReturnType<typeof readFormat>>) {
    if (
      plan &&
      (plan.template !== template ||
        plan.source !== source ||
        JSON.stringify(plan.format) !== JSON.stringify(format))
    )
      throw Error(
        msg("Export settings or template changed. Review and retry."),
      );
    await backups();
    await (plan ?? settings).verify();
    if ((await access()) !== created || matching(z) !== rules)
      throw Error(
        msg("Export settings or template changed. Review and retry."),
      );
  }
  await verify();
  return { binding, rules, verify };
}
