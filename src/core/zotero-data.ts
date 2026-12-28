import { multipartDate } from "./date";
import { citation } from "./locator";

type Tag = { tag: string };
type Convert = (html: string, child: any) => string | Promise<string>;
export interface Child {
  id: number;
  key: string;
  dateModified: string;
  tags: Tag[];
  note: string;
}
// loadAllData performs database reads even when the data is already cached.
// Skip it only when Zotero confirms all needed types.
export async function loadItem(item: any, ...types: string[]) {
  if (item._loaded?.primaryData && types.every((type) => item._loaded[type]))
    return;
  await item.loadAllData?.();
}
async function children(z: any, ids: number[]): Promise<any[]> {
  if (!ids.length) return [];
  const items = await z.Items.getAsync(ids);
  if (items.length !== ids.length)
    throw Error(
      "Some Zotero children are unavailable. Reload the item and try again.",
    );
  return items.filter((item: any) => item && !item.deleted);
}
export async function childNotes(
  item: any,
  z: any,
  convert?: Convert,
): Promise<Child[]> {
  await loadItem(item, "childItems");
  return readNotes(item, z, convert);
}
async function readNotes(
  item: any,
  z: any,
  convert?: Convert,
): Promise<Child[]> {
  const notes = await children(z, item.getNotes());
  for (const note of notes) await loadItem(note, "tags", "note");
  return Promise.all(
    notes.map(async (n) => ({
      id: n.id,
      key: n.key,
      dateModified: n.dateModified,
      tags: n.getTags(),
      note: convert ? await convert(n.getNote(), n) : "",
    })),
  );
}
export function imageReference(id: string, imageRelativePath: string) {
  const imageBaseName = imageRelativePath.slice(
    imageRelativePath.lastIndexOf("/") + 1,
  );
  return {
    id,
    type: "image" as const,
    imageRelativePath,
    imageBaseName,
    imageExtension: imageBaseName.slice(imageBaseName.lastIndexOf(".") + 1),
  };
}
export type Image = ReturnType<typeof imageReference>;
export async function context(item: any, z: any, convert: Convert) {
  await loadItem(
    item,
    "itemData",
    "creators",
    "tags",
    "relations",
    "childItems",
  );
  const fields = [
    "title",
    "publicationTitle",
    "repository",
    "archive",
    "archiveLocation",
    "archiveID",
    "date",
    "url",
    "DOI",
    "extra",
    "abstractNote",
  ];
  const meta = Object.fromEntries(
    fields.map((k) => [k, item.getField(k, false, true) || ""]),
  );
  const raw = meta.date;
  meta.date =
    multipartDate(item.getField("date", true, true)) ||
    (raw && z.Date?.strToISO?.(raw)) ||
    raw;
  const creators = item.getCreatorsJSON().map((c: any) => ({
    creatorType: c.creatorType,
    firstName: c.firstName || "",
    lastName: c.lastName || "",
    name: c.name || "",
  }));
  const authors = creators
    .filter((c: any) => c.creatorType === "author")
    .map(
      (c: any) => c.name || [c.firstName, c.lastName].filter(Boolean).join(" "),
    )
    .join(", ");
  const library = z.Libraries.get(item.libraryID);
  const prefix =
    library.libraryType === "group" ? "groups/" + library.groupID : "library";
  const relations = [];
  for (const key of item.relatedItems) {
    const rel = await z.Items.getByLibraryAndKeyAsync(item.libraryID, key);
    if (!rel || rel.deleted) continue;
    await loadItem(rel, "itemData");
    relations.push({
      title: rel.getField("title", false, true),
      citekey: citation(rel, z.BetterBibTeX),
    });
  }
  const attachments = [],
    images = [];
  for (const file of await children(z, item.getAttachments())) {
    await loadItem(file, "itemData", "childItems");
    const local = file.isFileAttachment();
    const path = local
      ? ((await file.getFilePathAsync?.()) ?? file.getFilePath?.())
      : "";
    attachments.push({
      path: path || "",
      title: file.getField("title", false, true),
      contentType: file.attachmentContentType,
    });
    if (local && file.isPDFAttachment()) {
      // The default object mode uses synchronous Items.get and fails on a
      // cold cache. Older shims may still return the objects directly.
      const ids = file.getAnnotations(false, true);
      const annotations =
        typeof ids[0] === "object" ? ids : await children(z, ids);
      for (const a of annotations) {
        if (!a || a.deleted) continue;
        if (!a._loaded?.annotation && a.loadDataType)
          await a.loadDataType("annotation");
        else await loadItem(a, "annotation");
        if (a.annotationType === "image")
          images.push({
            id: a.key as string,
            cache: z.Annotations.getCacheImagePath(a) as string,
            pdf: file.key as string,
            attachment: attachments.length - 1,
            // Filtered-out notes shouldn't require deferred PDF geometry.
            async position(): Promise<string> {
              if (!a._loaded?.annotationDeferred && a.loadDataType)
                await a.loadDataType("annotationDeferred");
              return a.annotationPosition;
            },
          });
      }
    }
  }
  const notes = await readNotes(item, z, convert);
  // Separate children even when the template trims loop whitespace.
  for (const n of notes) if (n.note) n.note += "\n\n";
  const data = {
    ...meta,
    creators,
    authors,
    itemType: item.itemType,
    citekey: citation(item, z.BetterBibTeX),
    desktopURI: "zotero://select/" + prefix + "/items/" + item.key,
    tags: item.getTags(),
    relations,
    attachments,
    notes,
    annotations: [] as Image[],
  };
  return { data, images };
}
