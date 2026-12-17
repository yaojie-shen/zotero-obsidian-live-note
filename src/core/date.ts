// A Zotero multipart value begins with the SQL date followed by the original
// display text. A zero month or day indicates reduced precision.
export function multipartDate(value: string) {
  const prefix = /^(?!0000)(\d{4}-\d{2}-\d{2})(?=\s|$)/.exec(value)?.[1];
  return prefix?.replace(/(?:-00)+$/, "");
}
