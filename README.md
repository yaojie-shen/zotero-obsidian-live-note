# Obsidian Live Note

Use Obsidian-style editing in native Zotero **Notes**. Type Markdown shortcuts, expand LaTeX snippets and follow wikilinks in the library or PDF reader. Zotero keeps your child notes as rich text and handles saving, undo and sync.

**One-way export** can update the child-note section of an existing Obsidian note on save. Obsidian Live Note reads the first Zotero Integration export format and renders a compatible Nunjucks template locally in Zotero. It does not run Obsidian or call Zotero Integration’s import command to export. Edit the Markdown file in Obsidian. Changes there never sync back into Zotero.

## Install or upgrade

If upgrading from 1.1.0 or earlier, save pending edits in the old sidebar or tabs first. Resolve external-change warnings and keep a separate copy of conflicting text. The old version handles shutdown. Once it closes, the new version cannot recover a discarded buffer.

1. Download the XPI when available from [Releases](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases), or [build it locally](DEVELOPING.md).
2. In **Tools → Plugins**, use the gear menu and choose **Install Plugin From File**. Select `zotero-obsidian-live-note.xpi`. Install over the previous version to keep preferences. The plugin ID is unchanged. If your version uses the previous update feed, install this build manually to switch to the new feed.
3. In **Settings → Obsidian Live Note**, choose the vault root containing `.obsidian`, or use **Use MarkDB** to inherit its directory. Select the root even if the papers live in a subfolder. If you only want native editing, turn off **One-way export**. Features are initially enabled and can be switched independently.
4. In the library, select a child note in the Notes section, or open a PDF and select a child note in the yellow Notes panel. For automatic export, wait for **Verified** before editing for the first time.

Native editing targets Zotero 10 on macOS. The existing manifest allows 7.0 through 10.x. Native editing depends on internal Zotero 10 interfaces. Manual commands require Zotero’s MenuManager. Earlier versions and other operating systems have not been validated. Vault paths must be absolute POSIX paths without symbolic links.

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

The plugin reads literal snippet definitions and variables from `.obsidian/plugins/obsidian-latex-suite/data.json`. It supports string triggers, bounded regex captures, mode and priority flags, numbered stops, defaults and visual selections. While the settings load, you can type normally, use Markdown and follow links. Suite shortcuts apply only to new input once the settings are ready. If the file is missing or unreadable, a small built-in set becomes available. It never runs JavaScript from the snippet list. The common `iden1`–`iden9` matrix shortcut has a built-in implementation. External snippet files, arbitrary callbacks, complex regular expressions, linked editing of repeated placeholders, concealment and full bracket colorization are unsupported. Reload the plugin after editing that configuration.

Search reads visible Markdown files and caches their metadata. It refreshes asynchronously on searches after 20 seconds. Search by filename, relative path or YAML aliases. Paper search uses the citation key, title, author and aliases of identifiable papers. Use a distinct basename for each paper. Ordinary duplicate names insert a relative path. Selecting an alias inserts `[[target|alias]]`. Selecting a result never edits or creates a target file.

## Read and follow wikilinks

The native editor displays `[[Sample Topic|Demo]]` as **Demo**. Click it to see **Obsidian note · Sample Topic** and **Shown as Demo**. Click the title to open the file in Obsidian. A link without an alias shows only the target. Literal links, including `[[@paper]]`, keep their brackets and aliases in saved Zotero data and Markdown. Disabling the corresponding **Wikilinks** setting reveals the source.

- For literal wikilinks, **Edit** selects the target and alias inside the brackets. **Unlink** leaves the visible text. Use Zotero undo to reverse it. With the caret in the label, Shift+Tab focuses the controls, Esc dismisses them and Cmd/Ctrl+Enter opens the note. Cmd/Ctrl-click also opens it.
- Existing Zotero hyperlinks keep their native popup and edit and unlink buttons. Supported targets include a unique vault filename, a vault-relative note path and `obsidian://open` links to that vault. A recognized hyperlink exports as a wikilink using its target and displayed text. Opening a note does not rewrite its HTML. Bare mentions stay plain text. Web and Zotero links retain their normal behavior.
- Use vault-relative paths for duplicate names. The plugin checks filenames again before opening a local note. Embeds, heading and block references, links split across formatting runs and links inside code or equations are outside the inline display feature. If an existing export uses a different representation, reconcile it as described below.

The card uses a list of filenames cached for up to 20 seconds. An external rename can take that long to appear on the next click. If the list is unavailable, only a possible local link waits for a lookup, for up to 120 ms. If the lookup fails, takes longer or finds no unique target, the native popup stays in place for that selection. Click away and select the link again to retry. Web and Zotero links skip the lookup.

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
- A first read compares the import area with the current rendered child notes. It tolerates differences in newline style and blank lines at the boundaries. On a match, it remembers the verified hash in memory. When an automatic export replaces the file, it stores the hash and child keys in the Zotero profile. Timestamps alone never authorize replacement.
- The template receives saved child notes and their tags. Use the template to decide which notes to display. For each referenced annotation image, emit a wiki embed using its `imageRelativePath`. Missing images are copied from Zotero without overwriting existing files.
- **Paused** means review is needed. Back up personal edits, compare the existing import area with **Copy proposed text** when available, and reconcile only that area in the Markdown file. Keep personal text in a persist block. Use **Recheck** to compare again. Recheck does not force a write. For a missing target, import it explicitly in Obsidian or use **Create Obsidian Note…** in the library item menu. For deleted or empty children, restore them or intentionally reconcile the Markdown yourself.
- Before replacement the plugin verifies a full-file backup under `obsidian-live` in the Zotero profile. Backup names start with the library ID and parent item key. To recover, disable automatic export and compare the appropriate backed-up Markdown with the current file before restoring. These local snapshots contain private notes and are not pruned automatically.
- The writer stages a neighboring temporary file and checks the original bytes again before rename. Another process could still change the file between that check and replacement. Avoid simultaneous edits during export.

## Vault options

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path using Zotero’s Config Editor. The plugin reads each option first under `extensions.zotero.obsidianlive.`, then under `extensions.zotero.mdbc.`. With **Use MarkDB** active, changing the inherited directory reloads the vault index and LaTeX settings. Queued exports and manual commands for the previous directory are cancelled. A local directory override takes precedence. Manual commands scan the vault on each invocation.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | To restrict matching to a filename pattern, use `customfileregexp` for a case-insensitive pattern whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` uses filenames, `citekeyyaml` uses frontmatter, and `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | Default YAML key is `citekey`. The first regexp group identifies the Zotero item key. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Enable vault and relative file addressing, or use absolute path addressing. The vault name defaults to the folder name. |

## Library item menu

Right-click one regular item, child note or child attachment and choose **Obsidian Live Note**. All three commands use the parent item. They work independently of automatic export. Wait for Zotero to finish saving before a manual export.

| Command | Effect |
| --- | --- |
| **Open in Obsidian** | Open the uniquely matched file using the configured Obsidian URI mode. No file is created. |
| **Create Obsidian Note…** | Confirm the destination for an unmatched item with a citation key. Existing matches, output collisions and unsafe paths stop creation. |
| **Refresh Entire Note from Zotero…** | Confirm a full template refresh of a matched file. It replaces **everything outside persist blocks**, including metadata and personal edits there. It preserves named blocks byte-for-byte and verifies a full backup first. |

Creation and refresh default to Cancel. Manual full refresh can replace an unverified import, so compare edits first. A previous verified baseline still protects a changed import area or removed child. Refresh requires matching protected content. Incomplete, nested, duplicate or reordered markers stop the operation. A timestamp change alone does not trigger a write. Use the profile backup for recovery.

Create and Refresh require a valid citation key. Use the format settings above. A new file needs a unique identifier, such as an **Open in Zotero** link in the generated header, for later matching.

## Template compatibility

The local renderer supports a subset of Zotero Integration templates. It supplies selected item fields, creators, tags, relations, attachment metadata, converted child notes and referenced image annotations. Use `filterby`, `format` and `{% persist "name" %}` blocks. Check a sample export before refreshing an entire note. Templates can include private fields and local attachment paths in the output.

Nunjucks, Moment, Turndown and YAML are bundled offline. Zotero provides the native rich-text and math renderers. Templates execute in a separate unprivileged Gecko sandbox with serialized data. Only single-file templates are supported. External template loaders, PDF extraction and OCR are unavailable.

## Further reading

See the [source repository](https://github.com/yaojie-shen/zotero-obsidian-live-note), [changelog](CHANGELOG.md) and [development and packaging guide](DEVELOPING.md).

## License

[MIT](LICENSE) © 2026 Yaojie Shen. Bundled dependencies retain their own licenses in `THIRD-PARTY-NOTICES.txt` inside the XPI.
