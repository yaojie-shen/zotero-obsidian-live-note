# Changelog

## 1.1.2

- Read export paths from the first Zotero Integration format in the selected vault. Stop before writing when a required setting is missing or unsafe. Keep editing and navigation available.

- Show the localized Obsidian title and alias on the first visible frame of a recognized native link. Keep Zotero’s Edit and Unlink controls and the original note HTML.
- Reuse verified filenames for display and check the vault again before opening or exporting. Leave ordinary URLs alone and keep Zotero’s popup for ambiguous, missing or slow lookups.
- Reload rules and discard pending work when the effective vault changes, including directories inherited from MarkDB.
- Track the selected label when Zotero reuses a popup. Restore visible native controls when switching to an ordinary link. Keep the card aligned while scrolling and discard pending results on dismissal or editor teardown.

## 1.1.1

- Use yellow Notes as the sole editor in the library and PDF reader. Remove the purple navigation button, overlay, standalone Markdown tab, frame messaging and editor-only dependencies. Settings and plugin branding remain.
- Move Open in Obsidian, creation and full refresh to the library item context menu. Creation and full refresh require confirmation. Refresh verifies a backup and preserves named blocks. Automatic export remains limited to verified import areas.
- Show wikilink labels inline and identify Obsidian targets and aliases in a single popup. Keep literal Markdown intact and recognize existing native links to uniquely matched notes. Preserve Zotero links when converting child HTML.
- Keep link actions and the export warning within narrow note panes. Localize menu and link controls in English and Simplified Chinese.

## 1.1.0

- Enhance native child notes in the library and PDF reader with optional typography, Markdown shortcuts, math snippets and wikilink completion.
- Add settings for the vault, editor features and one-way export, with English and Simplified Chinese labels.
- Export native saves to the verified import area in existing Markdown files. Pause on conflicts, deleted children, missing images and ambiguous matches. Keep recoverable backups in the Zotero profile.
- Preserve the separate Markdown sidebar and full-width tab. Manual full refresh remains distinct from automatic export.
- Generate a reproducible XPI, a hashed update manifest and bundled dependency notices.

## 1.0.1

- Move the Markdown editor to a dedicated full-height Zotero sidebar page.
