# Obsidian Live Note

Edit a linked Markdown note in Zotero’s Item Pane or open it in a full-width tab. The editor uses CodeMirror 6, Markdown-it and bundled KaTeX. It works offline and reads images from the configured vault. External links open only on click.

## Installation and use

Build with `npm ci && npm run build` on Node 24 or newer. In Zotero’s Plugins window, choose **Install Plugin From File** and select `dist/zotero-obsidian-live.xpi`. The build never installs the plugin. The target is Zotero 10.0.11. The declared compatibility range is 7.0 through 10.x.

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path using Zotero’s Config Editor. The plugin reads each option first under `extensions.zotero.obsidianlive.`, then under `extensions.zotero.mdbc.`. Rescan after changing settings.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | To restrict matching to a filename pattern, use `customfileregexp` for a case-insensitive pattern whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` uses filenames, `citekeyyaml` uses frontmatter, and `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | Default YAML key is `citekey`. The first regexp group identifies the Zotero item key. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Enable vault and relative file addressing, or use absolute path addressing. The vault name defaults to the folder name. |

Select a regular item or open its PDF, then click the purple Obsidian icon in the right sidebar. Use Info or another native icon to leave the editor. The properties list contains no embedded editor. Use the filename menu to switch matches. Click a rendered line to edit its Markdown. Use the disclosure arrow to fold a callout, **Edit** to change its source, and **Live** to switch to Source. Click an image to enlarge it. A cache miss triggers a debounced retry at most once every 30 seconds across panes. **Rescan Vault** bypasses the cooldown. Unreadable files and folders are skipped. Opening the same file again reuses its tab in that window. Hidden folders are skipped. Use explicit vault-relative paths for duplicate attachment names.

Edits save after 600 ms, on blur, on item change, or with Cmd/Ctrl+S. Saves compare the complete on-disk text with the loaded snapshot and use an adjacent temporary file for atomic replacement. If the file changes externally while dirty, resolve the banner before closing. Reload discards local edits. Overwrite replaces the external version. An atomic rename cannot prevent a separate writer from racing between the final read and replacement. The pane and tab synchronize through disk.

## Create and refresh Markdown files

Selecting an unmatched item only shows its citation key, vault folder and child-note counts. **Create Obsidian Note** requires a citation key and a configured vault. It opens an existing target without replacing it. A new note opens with the insertion point inside `exampleBlock`. Click **Write personal notes…** to enter an empty block, including notes imported with adjacent markers.

The plugin reads the first export format from `.obsidian/plugins/obsidian-zotero-desktop-connector/data.json` and loads its Nunjucks template from the vault on each import. Provide a template and the path settings needed for the operation. The template must exist. Use vault-relative paths without traversal or symlinks.

**Sync from Zotero** saves pending edits and refreshes the current Markdown file. A dot indicates newer item or child-note timestamps or unreflected child text. PDF image annotations use cached PNGs named by annotation key and never replace existing files. The plugin never writes the Markdown document to Zotero.

Keep personal writing inside `%% begin exampleBlock %%` and `%% end exampleBlock %%`. A refresh replaces generated text, including edits outside persist blocks. Click **Undo** or press Cmd/Ctrl+Z immediately to reverse it in the open editor. Missing, duplicate or incomplete required markers stop sync. Existing named blocks survive refresh byte-for-byte. For subsequent imports in Obsidian, keep the matching persist tags in the Zotero Integration template.

Nunjucks, Moment, Turndown, KaTeX and its fonts are bundled offline. Templates execute in a separate unprivileged Gecko sandbox with serialized data. This supports the single-file Markdown export workflow. External template loaders, PDF extraction and OCR are unavailable.

## Verification

Run `npm run typecheck && npm test && npm run build`. Use only an isolated synthetic vault for browser checks. Set `VAULT` explicitly and keep screenshots and test data outside the repository.

Rendering is block-oriented. The active line exposes Markdown, with inline math and comments tracked separately. Source mode is available for complex nested Markdown and syntax from other Obsidian plugins. The editor does not run vault scripts or load vault themes.
