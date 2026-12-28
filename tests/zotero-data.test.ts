import { expect, test, vi } from "vitest";
import { childNotes, context } from "../src/core/zotero-data";
import { render } from "../src/core/template";

function cold<T extends object>(fields: T) {
  let ready = false;
  const loadAllData = vi.fn(async () => {
    await Promise.resolve();
    ready = true;
  });
  return new Proxy(
    { ...fields, loadAllData },
    {
      get(target, key, receiver) {
        if (!ready && key in fields && key !== "deleted")
          throw Error("UnloadedDataException: " + String(key));
        return Reflect.get(target, key, receiver);
      },
    },
  );
}
function fixture(
  raw = "Oct. 16, 2021",
  multipart = "2021-10-16 Oct. 16, 2021",
) {
  const note = cold({
    id: 1,
    key: "NOTE",
    getTags: () => [],
    getNote: () => "<p>child</p>",
  });
  const rel = cold({
    getField: (name: string) => (name === "title" ? "Earlier" : "earlier"),
  });
  const annotations = vi.fn((trashed: boolean, ids: boolean) => {
    if (trashed || !ids) throw Error("Synchronous annotation access");
    return [3, 4];
  });
  const file = cold({
    isFileAttachment: () => true,
    isPDFAttachment: () => true,
    getFilePathAsync: async () => "/docs/async.pdf",
    getFilePath: () => {
      throw Error("Unexpected synchronous path lookup");
    },
    getField: () => "Attachment",
    getAnnotations: annotations,
  });
  const image = cold({ key: "PNG", annotationType: "image" });
  const cache = [
    null,
    note,
    file,
    image,
    { deleted: true, annotationType: "image" },
  ];
  const item = cold({
    key: "PARENT",
    itemType: "conferencePaper",
    libraryID: 1,
    getNotes: () => [1],
    getAttachments: () => [2],
    getCreatorsJSON: () => [],
    getTags: () => [],
    relatedItems: ["OTHER"],
    getField: (field: string, unformatted: boolean, mapped: boolean) => {
      if (field === "publicationTitle" && mapped && !unformatted)
        return "Proceedings";
      if (field === "date") return unformatted ? multipart : raw;
      return "";
    },
  });
  const z = {
    Items: {
      getAsync: vi.fn(async (ids: number[]) => ids.map((id) => cache[id])),
      getByLibraryAndKeyAsync: async () => rel,
    },
    Libraries: { get: () => ({ libraryType: "user" }) },
    Annotations: { getCacheImagePath: () => "/cache/library/PNG.png" },
    Date: { strToISO: vi.fn((_date: string): string | false => false) },
  };
  return { item, rel, note, file, image, z, annotations };
}
test("child note summary and conversion wait for parent and child data", async () => {
  const { item, z } = fixture();
  expect(await childNotes(item, z, (s) => s)).toMatchObject([
    { key: "NOTE", note: "<p>child</p>" },
  ]);
});
test("cold Zotero items use mapped fields, async paths and annotation IDs", async () => {
  const { item, z, annotations } = fixture();
  const { data, images } = await context(item, z, (s) => s);
  expect(data).toMatchObject({
    publicationTitle: "Proceedings",
    date: "2021-10-16",
    attachments: [{ path: "/docs/async.pdf" }],
    relations: [{ title: "Earlier", citekey: "earlier" }],
  });
  expect(annotations).toHaveBeenCalledWith(false, true);
  expect(z.Items.getAsync).toHaveBeenCalledWith([3, 4]);
  expect(images).toMatchObject([
    { id: "PNG", cache: "/cache/library/PNG.png", attachment: 0 },
  ]);
});
test.each([
  ["2021-10-00 October 2021", "2021-10"],
  ["2021-00-00", "2021"],
  ["2021-10-16 2021-10-16", "2021-10-16"],
])("normalizes Zotero multipart %s", async (multipart, expected) => {
  const { item, z } = fixture("display date", multipart);
  expect((await context(item, z, (s) => s)).data).toMatchObject({
    date: expected,
  });
});
test("Zotero parses a localized display date if the SQL date is unknown", async () => {
  const { item, z } = fixture("localized", "0000-00-00 localized");
  z.Date.strToISO.mockReturnValue("2006-11-03");
  expect((await context(item, z, (s) => s)).data).toMatchObject({
    date: "2006-11-03",
  });
  expect(z.Date.strToISO).toHaveBeenCalledWith("localized");
});
test.each([
  ["November 3rd, 2006", "2006-11-03"],
  ["Oct. 16, 2021", "2021-10-16"],
  ["2021/10/16", "2021-10-16"],
  ["2021-10-00", "2021-10-01"],
  ["2021-00-00", "2021-01-01"],
  ["2021-10-16 2021-10-16", "2021-10-16"],
  ["2021/02/30", ""],
])("format parses %s strictly", (date, expected) => {
  expect(
    render(
      JSON.stringify({
        source: '{{ date | format("YYYY-MM-DD") }}',
        data: { date },
      }),
    ),
  ).toBe(expected);
});

test("child note conversion awaits asynchronous editor replies", async () => {
  const { item, z } = fixture();
  const { data } = await context(item, z, async (html) =>
    html.replace(/<[^>]+>/g, ""),
  );
  expect(data.notes[0].note).toBe("child\n\n");
  await expect(
    childNotes(item, z, async () => {
      throw Error("editor closed");
    }),
  ).rejects.toThrow("editor closed");
});
