import { citation } from "./locator";
import { importPattern, persistPattern } from "./persist";

type Tag = { tag: string };
type Convert = (html: string) => string;
export interface Child {
  id: number;
  key: string;
  dateModified: string;
  tags: Tag[];
  note: string;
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
  const notes = await children(z, item.getNotes());
  return notes.map((n) => ({
    id: n.id,
    key: n.key,
    dateModified: n.dateModified,
    tags: n.getTags(),
    note: convert ? convert(n.getNote()) : "",
  }));
}
export function summary(notes: Child[]) {
  return notes.length + " Zotero note" + (notes.length === 1 ? "" : "s") +
    " (" + notes.length + " available to the template)";
}
export function stale(text: string, modified: string, notes: Child[]) {
  const imported = Date.parse(importPattern.exec(text)?.[1] || "");
  const newer = (date: string) =>
    !!date &&
    Date.parse(date.includes(" ") ? date.replace(" ", "T") + "Z" : date) >
      imported;
  const body = text.replace(persistPattern, "").replace(/\r\n/g, "\n");
  return (
    newer(modified) ||
    notes.some((n) => {
      if (newer(n.dateModified)) return true;
      // The template substitutes a wiki image or nothing at each Go link.
      return n.note
        .split(/\[Go to annotation\]\(zotero?:\/\/[^ ]+?\)/g)
        .some((part) => part.trim() && !body.includes(part.trim()));
    })
  );
}
export type Image = { type: "image"; id: string; imageRelativePath: string };
export async function context(item: any, z: any, convert: Convert) {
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
    fields.map((k) => [k, item.getField(k) || ""]),
  );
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
    if (rel && !rel.deleted)
      relations.push({
        title: rel.getField("title"),
        citekey: citation(rel, z.BetterBibTeX),
      });
  }
  const attachments = [],
    images = [];
  for (const file of await children(z, item.getAttachments())) {
    const path = file.isFileAttachment() ? file.getFilePath() || "" : "";
    attachments.push({
      path,
      title: file.getField("title"),
      contentType: file.attachmentContentType,
    });
    if (file.isFileAttachment() && file.isPDFAttachment())
      for (const a of file.getAnnotations()) {
        if (!a.deleted && a.annotationType === "image")
          images.push({
            id: a.key as string,
            cache: z.Annotations.getCacheImagePath(a) as string,
          });
      }
  }
  const notes = await childNotes(item, z, convert);
  // Separate adjacent notes even when the template trims whitespace.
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
