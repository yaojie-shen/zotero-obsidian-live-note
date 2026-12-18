# Changelog

## 1.2.1

- Create native callouts from the slash menu or convert existing paragraphs and quotes with Format Text. Edit titles, switch types and folding defaults, or convert back in place.

## 1.2.0

- Display Obsidian callouts and Minimal task markers in native Notes. Fold nested callouts, edit task markers and preserve their Markdown on export.
- Follow Zotero’s timing for manual inline and display math. Use `\$` for literal dollars. Slash and wiki completion no longer infer prices.
- Type `/` at a line start or after whitespace in library and PDF reader child notes. Filter native formatting, math and link commands in English. Use the keyboard or mouse and undo the command in one step.
- Enable or disable the slash menu independently. Keep queries literal on cancellation and let Zotero handle typing in links, code and formulas.
- Move one-way export status from the bottom of Notes to a document icon in the formatting toolbar. Hover or focus for status, then open details for the matched filename, error text, Copy proposed text and Recheck.
- Keep the native Edit and Unlink controls with their link if a lookup finishes while the label is offscreen.

## 1.1.2

- Read export paths from the first Zotero Integration format in the selected vault. Stop before writing on missing or unsafe required settings while keeping editing and navigation active.
- Follow child-note filters when preparing annotation images, attachments, and verified child keys. Pause when the template drops a required embed or the add-on cannot verify the rendered notes.
- Use CommonMark to distinguish item links in callouts and blockquotes from code examples inside lists or after thematic breaks. Check HTML anchors for conflicts and match configured item keys against the original Markdown. Check link destinations for conflicting item keys even when a title or reference definition prevents a positive match. Recheck for duplicates and changed image bytes before writing.
- Check web item owners as well as item keys. Pause on an unknown or conflicting personal account or group, and keep checking wrapped HTML addresses for duplicates.
- Check each child's contribution even when the combined text stays the same. Mark a pending write in the profile so an interrupted replacement cannot reuse the previous comparison.
- Verify the template's persist blocks and generated area before automatic updates. Stop a full refresh if repairing YAML would change protected text.
- Show the localized Obsidian title and alias on the first visible frame of a recognized native link, keeping Zotero's Edit and Unlink controls and original note HTML.
- Reuse verified filenames for display and recheck the vault before opening or exporting. Leave ordinary URLs alone and keep Zotero's popup for ambiguous, missing, or slow lookups.
- Reload rules and discard pending work when the effective vault changes, including MarkDB-inherited directories.
- Track the selected label when Zotero reuses a popup, restore native controls on ordinary links, keep cards aligned while scrolling, and drop pending results on dismissal or editor teardown.

## 1.1.1

- Make yellow Notes the sole editor in the library and PDF reader. Remove the purple navigation button, overlay, standalone Markdown tab, frame messaging, and editor-only dependencies while keeping settings and branding.
- Move Open in Obsidian, creation, and full refresh to the library item context menu. Require confirmation for creation and refresh, verify a backup before refresh, preserve named persist blocks, and limit automatic export to verified import areas.
- Show wikilink labels inline and identify Obsidian targets and aliases in one popup. Keep literal Markdown intact, recognize native links to uniquely matched notes, and preserve Zotero links when converting child HTML.
- Keep link controls and export warnings within narrow note panes, and localize menu and link controls in English and Simplified Chinese.

## 1.1.0

- Enhance native child notes in the library and PDF reader with optional typography, Markdown shortcuts, math snippets, and wikilink completion.
- Add settings for the vault, editor features, and one-way export in English and Simplified Chinese.
- Export native saves into the verified import area of existing Markdown files. Pause on conflicts, deleted children, missing images, and ambiguous matches, and keep recoverable backups in the Zotero profile.
- Keep the separate Markdown sidebar and full-width tab alongside native editing, and keep manual full refresh distinct from automatic export.
- Produce a reproducible XPI, hashed update manifest, and bundled dependency notices.

## 1.0.1

- Move the Markdown editor to a dedicated full-height Zotero sidebar page.
