import { metadata } from "../core/locator";
import { priorMarkdown } from "../core/markdown";
import { type context, imageReference } from "../core/zotero-data";
import { ExportPaused } from "./catalog";
import { msg } from "./locale";

export function unverifiedImport() {
  return new ExportPaused(
    msg("Check the previous import’s citations, images and template."),
  );
}
type Data = Awaited<ReturnType<typeof context>>["data"];

function decoded(node: Element, name: string) {
  return JSON.parse(decodeURIComponent(node.getAttribute(name)!));
}

// Every native representation must identify the same canonical object.
// Do not infer the destination from the displayed label or a CSL id.
function reference(value: any, uri: string) {
  if (
    !value ||
    !Array.isArray(value.uris) ||
    value.uris.length !== 1 ||
    value.uris[0] !== uri ||
    Object.keys(value).some(
      (key) => !["uris", "itemData", "locator", "label"].includes(key),
    ) ||
    ("itemData" in value &&
      (!value.itemData ||
        value.itemData.id !== uri ||
        Object.keys(value.itemData).some(
          (key) =>
            key !== "id" &&
            /^(?:(?:parent)?item|library|group|user)?(?:id|key|uris?)$/i.test(
              key,
            ),
        )))
  )
    throw unverifiedImport();
}

function single(items: any, uri: string) {
  if (!Array.isArray(items) || items.length !== 1) throw unverifiedImport();
  reference(items[0], uri);
  return items[0];
}

// Keep the catalog authoritative over the whole document. The same literal
// can also appear in a fenced example. Only changing the actual parsed link
// can change the qualified identity. The probe is never written or opened.
function parentField(
  text: string,
  uri: string,
  probeURI: string,
  identifies: (value: string, target: string) => boolean,
) {
  if (!identifies(text, uri)) throw unverifiedImport();
  // Use the catalog's YAML boundary. Only Markdown can hide the link
  // inside a comment, math span or HTML preamble.
  const { body, invalid, ranges } = metadata(text);
  if (invalid) throw unverifiedImport();
  const start = text.length - body.length;
  // A matching source would contradict the synthetic key. Move only
  // this literal scalar with the probe, after verifying the real document.
  const source = ranges?.find((r) => r.name === "source" && r.scalar === uri);
  let sourceAt: number | undefined;
  if (source) {
    const key = text.slice(source.start, source.valueStart);
    const raw = text.slice(source.valueStart, source.end);
    // An anchor could change other fields through aliases.
    if (
      !/^(?:source|"source"|'source')[ \t]*:[ \t]*$/.test(key) ||
      ![uri, '"' + uri + '"', "'" + uri + "'"].includes(raw)
    )
      throw unverifiedImport();
    sourceAt = source.valueStart + raw.indexOf(uri);
  }
  const literal = "[Open in Zotero](" + uri + ")";
  const header = text.split(/%% begin .+? %%/i, 1)[0];
  let at = header.indexOf(literal, start);
  while (at >= 0) {
    const prefix = header
      .slice(header.lastIndexOf("\n", at) + 1, at)
      .replace(/^\uFEFF/, "");
    if (/^(?:> +(?:- \*\*[^*\r\n]+\*\*:: )?)?$/.test(prefix)) {
      const changed =
        text.slice(0, at) +
        "[Open in Zotero](" +
        probeURI +
        ")" +
        text.slice(at + literal.length);
      const paired =
        sourceAt === undefined
          ? changed
          : changed.slice(0, sourceAt) +
            probeURI +
            changed.slice(sourceAt + uri.length);
      if (identifies(paired, probeURI)) {
        // The CommonMark catalog does not interpret vault comments or math.
        // Keep these ambiguous preambles out of the linked layout.
        if (/%%|\$\$|</.test(header.slice(start, at))) throw unverifiedImport();
        return { prefix, changed, paired };
      }
    }
    at = header.indexOf(literal, at + literal.length);
  }
  throw unverifiedImport();
}

// Only a single, unambiguous citation of the actual parent. Preserve the
// native editor's display label, including localized page text.
function citations(fragment: DocumentFragment, uri: string) {
  const spans = fragment.querySelectorAll(".citation");
  const locations = new Map<Element, string>();
  for (const root of fragment.querySelectorAll("[data-citation-items]")) {
    single(decoded(root, "data-citation-items"), uri);
  }
  if (
    !spans.length ||
    spans.length !== fragment.querySelectorAll("[data-citation]").length ||
    spans.length !== fragment.querySelectorAll(".citation-item").length
  )
    throw unverifiedImport();
  for (const span of spans) {
    const item = single(decoded(span, "data-citation").citationItems, uri);
    if (
      !span.parentElement?.matches("p, li") ||
      span.matches(".math,.math-display,[data-annotation]")
    )
      throw unverifiedImport();
    for (
      let el: Element | null = span.parentElement;
      el;
      el = el.parentElement
    ) {
      if (
        !el.matches("div,p,li,ol,ul,blockquote") ||
        el.matches(".math,.math-display,[data-annotation]")
      )
        throw unverifiedImport();
    }
    const label = span.firstElementChild;
    if (
      !span.matches("span") ||
      span.children.length !== 1 ||
      !label?.matches("span.citation-item") ||
      label.children.length ||
      !label.textContent?.trim() ||
      /[\[\]\r\n]/.test(label.textContent) ||
      span.textContent !== "(" + label.textContent + ")"
    )
      throw unverifiedImport();
    locations.set(span, item.locator);
  }
  return locations;
}

// No paths or link destinations are extracted from the Markdown. The old
// coordinate name is only a candidate: the live annotation, its PDF, the
// native embedded file and the actual vault bytes all have to agree.
export async function previousImport({
  z,
  parent,
  prepared,
  previous,
  identifies,
  path,
  fileDigest,
  render,
  area,
  probe,
}: {
  z: any;
  parent: any;
  previous: string;
  identifies: (text: string, target: string) => boolean;
  prepared: {
    data: Data;
    fragments: Map<number, DocumentFragment>;
    native: Map<number, string>;
    coordinatePaths: Map<string, string>;
    rendered: string;
  };
  path: (name: string) => string;
  fileDigest: (name: string) => Promise<string>;
  render: (data: Data) => string;
  area: (text: string) => { before: string; body: string; after: string };
  probe: string;
}) {
  const { data, fragments, rendered: normal } = prepared;
  const [child] = data.notes;
  if (data.notes.length !== 1 || fragments.size !== 1) throw unverifiedImport();
  const fragment = fragments.get(child.id)!;
  const uri = z.URI.getItemURI(parent);
  if (
    !uri ||
    !/^[A-Z0-9]{8}$/.test(parent.key) ||
    fragment.querySelector(
      "img:not([data-annotation]), [data-live-image], a:not([href])",
    ) ||
    /!\[\[|%%\s*(?:begin|end)\s+/i.test(child.note)
  )
    throw unverifiedImport();
  for (const a of fragment.querySelectorAll("a")) {
    const href = a.getAttribute("href")!.trim();
    if (!href || /^(?:zotero|javascript|data):/i.test(href))
      throw unverifiedImport();
  }
  const locations = citations(fragment, uri);
  const probeURI =
    data.desktopURI.slice(0, -8) + probe.slice(0, 8).toUpperCase();
  if (probeURI === data.desktopURI) throw unverifiedImport();
  const field = parentField(normal, data.desktopURI, probeURI, identifies);
  // The template must vary the link. Its agreeing YAML may be static
  // or use the same variable, but no other bytes may change.
  const trial = render({ ...data, desktopURI: probeURI });
  if (
    parentField(previous, data.desktopURI, probeURI, identifies).prefix !==
      field.prefix ||
    (trial !== field.changed && trial !== field.paired)
  )
    throw unverifiedImport();

  // Resolve the live objects and file paths again on both sides of staging.
  // A cached path can still contain the old bytes after reassignment.
  async function inspect() {
    if (
      parent.deleted ||
      z.URI.getItemURI(parent) !== uri ||
      JSON.stringify(parent.getNotes()) !== JSON.stringify([child.id])
    )
      throw unverifiedImport();
    const links = new Map<string, string>(),
      embeds = new Map<string, string>();
    const images: Data["annotations"] = [];
    const assets = new Map<string, string>();
    const targets = new Map<string, { hash: string }>();
    const sources: string[][] = [];
    async function lookup(key: string) {
      if (!/^[A-Z0-9]{8}$/.test(key)) throw unverifiedImport();
      const item = await z.Items.getByLibraryAndKeyAsync(parent.libraryID, key);
      if (
        !item ||
        item.deleted ||
        item.key !== key ||
        item.libraryID !== parent.libraryID
      )
        throw unverifiedImport();
      return item;
    }
    const owner = await lookup(child.key);
    if (
      owner.id !== child.id ||
      owner.parentID !== parent.id ||
      !owner.isNote() ||
      owner.getNote() !== prepared.native.get(child.id) ||
      JSON.stringify(owner.getTags()) !== JSON.stringify(child.tags)
    )
      throw unverifiedImport();
    for (const node of fragment.querySelectorAll("[data-annotation]")) {
      const raw = node.getAttribute("data-annotation")!;
      const a = decoded(node, "data-annotation");
      const image = node.nodeName === "IMG";
      const citation = image
        ? node.nextElementSibling?.nextElementSibling
        : node.nextElementSibling;
      if (
        (image && node.nextElementSibling?.nodeName !== "BR") ||
        !citation ||
        !a.pageLabel ||
        locations.get(citation) !== a.pageLabel
      )
        throw unverifiedImport();
      const ann = await lookup(a.annotationKey);
      const pdf = await lookup(a.attachmentURI.split("/").pop());
      reference(a.citationItem, uri);
      if (
        pdf.parentID !== parent.id ||
        !pdf.isPDFAttachment() ||
        z.URI.getItemURI(pdf) !== a.attachmentURI ||
        ann.parentID !== pdf.id ||
        ann.annotationType !== (image ? "image" : "highlight") ||
        ann.annotationPageLabel !== a.pageLabel ||
        a.citationItem.locator !== a.pageLabel
      )
        throw unverifiedImport();
      const base = data.desktopURI
        .replace("/select/", "/open-pdf/")
        .slice(0, -parent.key.length);
      links.set(
        raw,
        `[Go to annotation](${base}${pdf.key}?page=${encodeURIComponent(a.pageLabel)}&annotation=${ann.key})`,
      );
      embeds.set(raw, "");
      if (!image) continue;
      if (!ann._loaded?.annotationDeferred && ann.loadDataType)
        await ann.loadDataType("annotationDeferred");
      const position = JSON.parse(ann.annotationPosition);
      const [x, y] = position.rects[0];
      const modern = data.annotations.find((im) => im.id === ann.key);
      const attached = await lookup(node.getAttribute("data-attachment-key")!);
      if (
        !modern ||
        attached.parentID !== child.id ||
        !attached.isEmbeddedImageAttachment() ||
        JSON.stringify(position) !== JSON.stringify(a.position) ||
        position.rects.length !== 1 ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isSafeInteger(position.pageIndex) ||
        String(position.pageIndex + 1) !== a.pageLabel
      )
        throw unverifiedImport();
      // The same per-PDF format was rendered for the live annotation.
      // Never take the folder or prefix from the note being verified.
      const relative = prepared.coordinatePaths.get(ann.key);
      if (!relative) throw unverifiedImport();
      const target = path(relative);
      if (assets.has(target)) throw unverifiedImport();
      const hash = await fileDigest(target);
      targets.set(target, { hash });
      assets.set(target, hash);
      sources.push([pdf.key, ann.key, attached.key, hash]);
      for (const file of [
        z.Annotations.getCacheImagePath(ann),
        await attached.getFilePathAsync(),
      ]) {
        if (!file || assets.has(file) || (await fileDigest(file)) !== hash)
          throw unverifiedImport();
        assets.set(file, hash);
      }
      images.push(imageReference(ann.key, relative));
      embeds.set(raw, "![[" + relative + "]]");
    }
    if (images.length !== data.annotations.length) throw unverifiedImport();

    return {
      images,
      targets,
      links,
      embeds,
      sources,
      evidence: JSON.stringify([sources, [...assets]]),
    };
  }
  const { images, targets, links, embeds, sources, evidence } = await inspect();
  // Require a transparent single-child layout. The real template must turn
  // the leading annotation links into exactly the independently rendered
  // text and embeds. Reading a note in a condition isn't participation.
  const note = priorMarkdown(fragment, data.desktopURI, links);
  const expected = priorMarkdown(fragment, data.desktopURI, embeds);
  const withNote = (value: string, annotations: Data["annotations"]) =>
    render({ ...data, notes: [{ ...child, note: value }], annotations });
  const rendered = withNote(note, images);
  const { body } = area(rendered);
  // Turndown may join a literal bang with an ordinary anchor. Account for
  // every image opener in the final bytes, including Markdown and raw HTML.
  let remaining = body;
  for (const image of images) {
    const embed = "![[" + image.imageRelativePath + "]]";
    if (!remaining.includes(embed)) throw unverifiedImport();
    remaining = remaining.replace(embed, "");
  }
  if (/!\[|<(?:img|image|picture|source)\b/i.test(remaining))
    throw unverifiedImport();
  // Both serializations must emit the whole child in the same position.
  // Wrapping the real input also catches content-dependent exclusions.
  function participates(
    text: string,
    value: string,
    annotations: Data["annotations"],
  ) {
    const marked = withNote(probe + value + probe, annotations);
    // A probe after a closing code fence changes Markdown parsing. Use
    // the verified original boundaries and compare every marked byte.
    const { before, body, after } = area(text);
    return (
      !text.includes(probe) &&
      marked ===
        before + "\n\n" + probe + body.slice(2, -2) + probe + "\n\n" + after &&
      marked.replaceAll(probe, "") === text
    );
  }
  if (
    expected.split("](" + data.desktopURI + ")").length !==
      locations.size + 1 ||
    body !== "\n\n" + expected + "\n\n" ||
    !participates(rendered, note, images) ||
    !participates(normal, child.note, data.annotations)
  )
    throw unverifiedImport();
  return {
    rendered,
    targets,
    // Keep the saved linked-v2 proof stable when adding template fields.
    proof: [
      "linked-v2",
      uri,
      child.key,
      images.map(({ id, type, imageRelativePath }) => ({
        id,
        type,
        imageRelativePath,
      })),
      sources,
    ],
    images,
    async verify() {
      if ((await inspect()).evidence !== evidence) throw unverifiedImport();
    },
  };
}
