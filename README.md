# Obsidian Live Note

Edit a linked Markdown note in Zotero’s Item Pane or open it in a full-width tab. The editor uses CodeMirror 6, Markdown-it and bundled KaTeX. It works offline and reads images from the configured vault. External links open only on click.

## Installation and use

Build with `npm ci && npm run build` on Node 24 or newer. In Zotero’s Plugins window, choose **Install Plugin From File** and select `dist/zotero-obsidian-live.xpi`. The build never installs the plugin. The target is Zotero 10.0.9. The declared compatibility range is 7.0 through 10.x.

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path using Zotero’s Config Editor. The plugin reads each option first under `extensions.zotero.obsidianlive.`, then under `extensions.zotero.mdbc.`. Rescan after changing settings.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | To restrict matching to a filename pattern, use `customfileregexp` for a case-insensitive pattern whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` uses filenames, `citekeyyaml` uses frontmatter, and `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | Default YAML key is `citekey`. The first regexp group identifies the Zotero item key. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Enable vault and relative file addressing, or use absolute path addressing. The vault name defaults to the folder name. |

Select a regular item or open its PDF. Use the filename menu to switch matches. Click a rendered line to edit its Markdown. Use the disclosure arrow to fold a callout, **Edit** to change its source, and **Live** to switch to Source. Click an image to enlarge it. A cache miss triggers a debounced retry at most once every 30 seconds across panes. **Rescan Vault** bypasses the cooldown. Unreadable files and folders are skipped. Opening the same file again reuses its tab in that window. Hidden folders are skipped. Use explicit vault-relative paths for duplicate attachment names.

Edits save after 600 ms, on blur, on item change, or with Cmd/Ctrl+S. Saves compare the complete on-disk text with the loaded snapshot and use an adjacent temporary file for atomic replacement. If the file changes externally while dirty, resolve the banner before closing. Reload discards local edits. Overwrite replaces the external version. An atomic rename cannot prevent a separate writer from racing between the final read and replacement. The pane and tab synchronize through disk.

## Verification

Run `npm run typecheck && npm test && npm run build`. Use only an isolated synthetic vault for browser checks. Set `VAULT` explicitly and keep screenshots and test data outside the repository.

Rendering is block-oriented. The active line exposes Markdown, with inline math and comments tracked separately. Source mode is available for complex nested Markdown and syntax from other Obsidian plugins. The editor does not run vault scripts or load vault themes.
