# Obsidian Live Note

Write in Zotero’s yellow **Notes** editor. On native save, the plugin can update the child-note section of a matching Obsidian note. Zotero remains the source of the child notes. No Markdown or vault metadata is written back into Zotero.

The purple **Obsidian Live Note** icon still opens the Markdown file itself. Use that page for personal writing, manual imports and file review. Opening a child note never switches to the purple page.

## Install or upgrade from 1.0.1

1. Download the XPI from [Releases](https://github.com/Yaojie-Shen/zotero-obsidian-live/releases), or [build it locally](DEVELOPING.md).
2. In **Tools → Plugins**, use the gear menu and choose **Install Plugin From File**. Select `zotero-obsidian-live.xpi`. Install over 1.0.1 to keep preferences. The plugin ID and update URL are unchanged.
3. In **Settings → Obsidian Live Note**, choose the vault root containing `.obsidian`, or use **Use MarkDB** to inherit its directory. Select the root even if the papers live in a subfolder. If you only want native editing, turn off **One-way export**. Features are initially enabled and can be switched independently.
4. In the library, select a child note in the Notes section, or open a PDF and select a child note in the yellow Notes panel. For automatic export, wait for **Verified** before editing for the first time.

Native editing targets Zotero 10 on macOS. The existing manifest allows 7.0 through 10.x. Native editing depends on internal Zotero 10 interfaces. Earlier versions and other operating systems have not been validated. Vault paths must be absolute POSIX paths without symbolic links.

## Write in yellow Notes

The native toolbar, rich text, note attachments, citations, annotation navigation, undo history, autosave and Zotero sync remain under Zotero’s control. Standalone notes, attachment notes, merge dialogs and separate note windows are outside the integration.

| Input | Result |
| --- | --- |
| `## `, `**bold**`, `*emphasis*`, `~~strike~~`, `==highlight==` | Native heading or styled text |
| `> `, `- `, three backticks, `[label](https://example.org)` | Zotero’s built-in quote, list, code and link rules |
| `$x_i$`, `mk`, `dm` on an empty line | Inline formula, empty inline formula or display formula |
| In math, `@a`, `sq`, `x/`, `//` | Alpha, square root, automatic fraction or fraction template |
| Tab | Expand a manual snippet, advance to a placeholder, leave a pair or leave math |
| `pmat`, then Tab, Enter, Shift+Tab | Start a matrix, add a column, add a row, leave the matrix |
| `[[` or `[[@` | Search vault notes or switch to papers |
| ↑ / ↓, Enter or Tab, Esc | Navigate, accept or dismiss results. Click to select. |

Zotero stores native notes as rich text. Disabling a shortcut restores Zotero’s own input rules. It does not undo formatting already saved. There is no general Obsidian plugin runtime. Markdown conversion is intentionally limited and may omit rich-text details such as table layout and custom colors.

The plugin reads literal snippet definitions and variables from `.obsidian/plugins/obsidian-latex-suite/data.json`. It supports string triggers, bounded regex captures, mode and priority flags, numbered stops, defaults and visual selections. A small built-in set works without the file. It never runs JavaScript from the snippet list. The common `iden1`–`iden9` matrix shortcut has a built-in implementation. External snippet files, arbitrary callbacks, complex regular expressions, linked editing of repeated placeholders, concealment and full bracket colorization are unsupported. Reload the plugin after editing that configuration.

Search reads visible Markdown files and caches their metadata. It refreshes asynchronously on searches after 20 seconds. Search by filename, relative path or YAML aliases. Paper search uses the citation key, title, author and aliases of identifiable papers. Use a distinct basename for each paper. Ordinary duplicate names insert a relative path. Selecting an alias inserts `[[target|alias]]`. Wikilinks remain literal in the native note and in exported Markdown. Selecting a result never edits or creates a target file.

## Configure export

In the vault you selected, set up the **first export format** in Obsidian’s Zotero Integration settings. Obsidian Live Note reads `exportFormats[0]` from `.obsidian/plugins/obsidian-zotero-desktop-connector/data.json` on each export. It never creates or changes these settings. Native editing, wikilink navigation and **Open in Obsidian** work independently of the export format.

| Setting | When it is needed |
| --- | --- |
| `templatePath` | Every export needs a readable, nonempty template file in the selected vault. |
| `outputPathTemplate` | Create uses the rendered path for a new file. Refresh and automatic export keep the existing matched file. |
| `imageOutputPathTemplate` | Required only when child notes reference images. The rendered folder must be inside the vault. |

Use vault-relative paths without traversal, hidden directories or symbolic links. If a required setting is missing or invalid, correct it in Zotero Integration and retry. The plugin stops before creating folders or writing files. It never guesses a destination.

## Automatic export and recovery

Place the generated child notes between two distinct, named persist blocks in your template. Keep the same two block names in the same order in the existing Markdown file. Put personal writing inside the blocks. Only the text between the end of the first block and the beginning of the second can change automatically. Frontmatter, metadata, both personal blocks, import dates and trailing text are untouched. Automatic export never creates a Markdown file. Opening, browsing or selecting an item does not write to the vault. A native child-note save schedules a check after 850 ms. Changes for the same parent coalesce. Pending work is cancelled on shutdown. Wait for **Exported** before quitting.

- Matching prefers the parent’s library and item key in an **Open in Zotero** link before the first protected block. A unique citation key or a configured MarkDB item-key pattern can also identify a file. Missing or ambiguous matches pause export.
- A first read compares the import area with the current rendered child notes. It tolerates differences in newline style and blank lines at the boundaries. On a match, it remembers the verified hash in memory. Successful writes also persist the hash and child keys in the Zotero profile. Timestamps alone never authorize replacement.
- The template receives saved child notes and their tags. Use the template to decide which notes to display. For each referenced annotation image, emit a wiki embed using its `imageRelativePath`. Missing images are copied from Zotero without overwriting existing files.
- **Paused** means review is needed. Back up personal edits, compare the existing import area with **Copy proposed text** when available, and reconcile only that area in the Markdown file. Keep personal text in a persist block. Use **Recheck** to compare again. Recheck does not force a write. For a missing target, import it explicitly in Obsidian or use the purple page. For deleted or empty children, restore them or intentionally reconcile the Markdown yourself.
- Before replacement the plugin verifies a full-file backup under `obsidian-live` in the Zotero profile. Backup names start with the library ID and parent item key. To recover, disable automatic export and compare the appropriate backed-up Markdown with the current file before restoring. These local snapshots contain private notes and are not pruned automatically.
- The writer stages a neighboring temporary file and checks the original bytes again before rename. Another process could still change the file between that check and replacement. Avoid simultaneous edits during export. Close or save dirty purple editors first.

## Vault options and the purple page

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path using Zotero’s Config Editor. The plugin reads each option first under `extensions.zotero.obsidianlive.`, then under `extensions.zotero.mdbc.`. Rescan after changing settings.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | To restrict matching to a filename pattern, use `customfileregexp` for a case-insensitive pattern whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` uses filenames, `citekeyyaml` uses frontmatter, and `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | Default YAML key is `citekey`. The first regexp group identifies the Zotero item key. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Enable vault and relative file addressing, or use absolute path addressing. The vault name defaults to the folder name. |

Select a regular item or open its PDF, then click the purple Obsidian icon in the right sidebar. Use Info or another native icon to leave the editor. The properties list contains no embedded editor. Use the filename menu to switch matches. Click a rendered line to edit its Markdown. Use the disclosure arrow to fold a callout, **Edit** to change its source, and **Live** to switch to Source. Click an image to enlarge it. A cache miss triggers a debounced retry at most once every 30 seconds across panes. **Rescan Vault** bypasses the cooldown. Unreadable files and folders are skipped. Opening the same file again reuses its tab in that window. Hidden folders are skipped. Use explicit vault-relative paths for duplicate attachment names.

Edits save after 600 ms, on blur, on item change, or with Cmd/Ctrl+S. Saves compare the complete on-disk text with the loaded snapshot and use an adjacent temporary file for atomic replacement. If the file changes externally while dirty, resolve the banner before closing. Reload discards local edits. Overwrite replaces the external version. An atomic rename cannot prevent a separate writer from racing between the final read and replacement. The pane and tab synchronize through disk.

## Manual creation and full refresh on the purple page

Selecting an unmatched item only shows its citation key, vault folder and child-note counts. **Create Obsidian Note** requires a citation key and a configured vault. It opens an existing target without replacing it. A new note opens with the insertion point inside `exampleBlock`. Click **Write personal notes…** to enter an empty block, including notes imported with adjacent markers.

The plugin reads the first export format from `.obsidian/plugins/obsidian-zotero-desktop-connector/data.json` and loads its Nunjucks template from the vault on each import. Provide a template and the path settings needed for the operation. The template must exist. Use vault-relative paths without traversal or symlinks.

**Sync from Zotero** is an explicit full refresh. It saves pending edits and refreshes the current Markdown file. A dot indicates newer item or child-note timestamps or unreflected child text. PDF image annotations use cached PNGs named by annotation key and never replace existing files. The plugin never writes the Markdown document to Zotero.

Keep personal writing inside `%% begin exampleBlock %%` and `%% end exampleBlock %%`. A refresh replaces generated text, including edits outside persist blocks. Click **Undo** or press Cmd/Ctrl+Z immediately to reverse it in the open editor. Missing, duplicate or incomplete required markers stop sync. Existing named blocks survive refresh byte-for-byte. For subsequent imports in Obsidian, keep the matching persist tags in the Zotero Integration template.

Nunjucks, Moment, Turndown, KaTeX and its fonts are bundled offline. Templates execute in a separate unprivileged Gecko sandbox with serialized data. This supports the single-file Markdown export workflow. External template loaders, PDF extraction and OCR are unavailable.

## Further reading

See [Changes](CHANGELOG.md) and [Development and packaging](DEVELOPING.md).
