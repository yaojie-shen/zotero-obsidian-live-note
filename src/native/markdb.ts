import { settings } from "../core/locator";
import { catalog, safePath, type CatalogIO } from "./catalog";
import { msg } from "./locale";

const local = "obsidianlive.sourcedir";
const inherited = "mdbc.sourcedir";

// Only the directory override is removed. Keep per-option overrides when
// validating the settings that would take effect after the switch.
export async function useMarkDB(
  z: any,
  io: CatalogIO,
  enabled: () => Promise<boolean>,
  current: () => boolean,
) {
  const prefs = z.Prefs;
  const previous = prefs.get(local);
  const source = prefs.get(inherited);
  const unavailable = msg(
    "Install and enable MarkDB-Connect in Zotero, then try again.",
  );
  const changed = msg("The vault settings changed. Try Use MarkDB again.");
  const available = async () => {
    try {
      return (await enabled()) && prefs.get("mdbc.enable") !== false;
    } catch {
      return false;
    }
  };
  if (!(await available())) return unavailable;
  if (typeof source !== "string" || !source.trim())
    return msg("Choose a vault folder in MarkDB-Connect first.");
  if (!current()) return changed;

  let root: string;
  try {
    root = settings((k) => (k === local ? undefined : prefs.get(k)), true).root;
  } catch {
    return msg(
      "Check the MarkDB filename filter, matching strategy and key settings.",
    );
  }

  // Search works in a read-only vault without a Zotero Integration template.
  // Only export readiness should require write access or an export format.
  const { symlink } = catalog(z, io);
  const vaultFolder = () => safePath(root, root + "/.obsidian", symlink, true);
  try {
    vaultFolder();
    const before = await io.stat(root);
    if (before.type !== "directory" || !z.File.pathToFile(root).isReadable())
      throw Error();
    await io.getChildren(root);
    if (!(await available())) return unavailable;
    const after = await io.stat(root);
    if (
      after.type !== "directory" ||
      (await io.stat(vaultFolder())).type !== "directory" ||
      !z.File.pathToFile(vaultFolder()).isReadable() ||
      before.creationTime !== after.creationTime ||
      !z.File.pathToFile(root).isReadable()
    )
      throw Error();
  } catch {
    return msg(
      "In MarkDB-Connect, choose a readable vault containing .obsidian. Avoid symbolic links.",
    );
  }
  if (
    !current() ||
    previous !== prefs.get(local) ||
    source !== prefs.get(inherited)
  )
    return changed;
  if (previous != null) prefs.clear(local);
  return msg("Using MarkDB-Connect’s vault folder.");
}
