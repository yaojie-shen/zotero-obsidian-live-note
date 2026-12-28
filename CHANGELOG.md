# Changelog

## 1.2.4

- Match Zotero Integration’s image folder, base name and PDF coordinates for new annotation images. Reuse identical files, preserve existing Live Note links and pause on conflicting images.

## 1.2.3

- Open the verified Obsidian paper note directly from the note toolbar popover (or `⌘`/`Ctrl`-click the toolbar icon).
- Add **Create Obsidian Note…** to the `Paused · No match` toolbar popover (with automatic recheck after creation or refresh), and replace the misplaced conflict prompt on `Changes pending the next native save.` with a one-click **Export now** button.
- Add a **Clear** button in Settings to disconnect the vault (including MarkDB inheritance) and disable all vault-linked features (wikilinks, vault search, Obsidian library menu actions, vault LaTeX snippets, and export) when using the editor standalone.
- Reduce iCloud Drive sync conflicts by overwriting existing matched notes in place under macOS iCloud Drive (after verifying the local profile backup) and increasing the automatic export save debounce to 2.5 seconds.
- Match Zotero's native Settings layout, group editing preferences, validate MarkDB settings before switching vaults, and rename alternate checkboxes in settings and docs.

## 1.2.2

- One-way export now starts off, including after upgrades from versions without vault-specific consent. Check the setup in Settings, then opt in for that vault. Manual commands remain available while automatic export is off.
- Read export paths from the first Zotero Integration format in the selected vault and prompt for missing settings before writing. Only creation needs an output filename, and only images in child notes included by the template need an image folder.
- Pass all live child notes to the template. Review tag filters before enabling export. Paper search now includes custom frontmatter field text.

## 1.2.1

- Create native callouts from the slash menu or convert existing paragraphs and quotes with Format Text. Edit titles, switch types and folding defaults, or convert back in place.

## 1.2.0

- Render Obsidian callouts and alternate checkboxes in native Notes. Fold nested callouts, edit task markers, and preserve their Markdown on export.
- Match Zotero's timing for manual inline and display math, use `\$` for literal dollars, and stop slash and wiki completion from inferring prices.
- Type `/` at a line start or after whitespace in library and PDF reader child notes to filter formatting, math, and link commands in English. Apply by keyboard or mouse and undo in one step.
- Toggle the slash menu independently, keep cancelled queries literal, and let Zotero handle typing in links, code, and formulas.
- Move one-way export status from the bottom of Notes to a document icon in the formatting toolbar. Hover or focus for status, and open details for matched filename, error text, Copy proposed text, and Recheck.
- Keep native Edit and Unlink controls with their link when a lookup finishes while the label is offscreen.

## 1.1.2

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
- Export native saves into the verified import area of existing notes. Pause on conflicts, deleted children, missing images, and ambiguous matches, and keep recoverable backups in the Zotero profile.
- Keep the separate Markdown sidebar and full-width tab alongside native editing, and keep manual full refresh distinct from automatic export.
- Produce a reproducible XPI, hashed update manifest, and bundled dependency notices.

## 1.0.1

- Move the Markdown editor to a dedicated full-height Zotero sidebar page.
