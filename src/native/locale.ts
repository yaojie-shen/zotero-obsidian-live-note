let translations: Record<string, string> = {};
export async function localize(z: any) {
  translations = JSON.parse(
    await z.File.getResourceAsync(
      "chrome://obsidianlivenote/locale/native.json",
    ),
  );
}
export function msg(english: string) {
  return translations[english] ?? english;
}
