# Obsidian Live Note

Obsidian Live Note brings nearly the full Obsidian editing experience to Zotero Notes. Open a PDF, select a child note, and write `## Main result` or `$x_i$` as you read. Add `[[Baseline Methods|baselines]]`, click the rendered link for a preview card, and click its title to open the note in Obsidian.

Zotero keeps your note as rich text and handles saving, undo, and sync. Optional one-way export updates the child-note section of a matching Markdown note locally on save.

## Get started

If upgrading from 1.1.0 or earlier, save pending edits in the old sidebar or tabs first, resolve external-change warnings, and keep a separate copy of conflicting text. The old version handles shutdown, and once it closes the new version cannot recover a discarded buffer.

1. [Build `zotero-obsidian-live-note.xpi` locally](DEVELOPING.md).
2. In Zotero, open **Tools → Plugins**, open the gear menu, and choose **Install Plugin From File**. Select `zotero-obsidian-live-note.xpi`. Installing over an earlier build keeps preferences because the plugin ID is unchanged. If your earlier copy used the previous update feed, install manually to switch feeds.
3. Select a disposable child note in the library **Notes** section, or open a PDF and pick one in the yellow **Notes** panel.
4. Try an edit right away. At the start of an empty paragraph, type `##` and press Space. Type `Summary` and press Enter. In the new paragraph, type `mk` to start an inline formula, type `@a` for alpha, then press Tab to leave the formula.

Markdown shortcuts, math formulas, and built-in math snippets work right away with no vault set. Features start enabled and toggle independently, so open **Settings → Obsidian Live Note** and turn off **One-way export** if you only want editing and navigation. In that same pane, choose the vault root containing `.obsidian` (or enable **Use MarkDB** to inherit its directory) when you want vault note and paper search, wikilink resolution and opening in Obsidian, vault LaTeX Suite snippets, or one-way export. Pick the vault root even if your papers live in a subfolder.

Native editing targets Zotero 10 on macOS and relies on internal Zotero 10 interfaces. Manual commands require Zotero's MenuManager. The manifest allows Zotero 7.0 through 10.x, though earlier versions and other operating systems are unvalidated. Vault paths must be absolute POSIX paths with no symbolic links. Only native child notes in the library and PDF reader are supported. Standalone notes, attachment notes, merge dialogs, and separate note windows stay unchanged.

## Writing in Zotero Notes

Zotero keeps control of the native toolbar, note attachments, citations, annotation navigation, and autosave. Disabling a shortcut restores Zotero's own input rules and leaves saved formatting alone. There is no general Obsidian plugin runtime, and Markdown conversion is intentionally limited and may drop rich-text details such as table layouts and custom colors.

| Input | Result |
| --- | --- |
| `##` then Space at the start of a paragraph | Level 2 heading. Type the title, then press Enter for a new paragraph. |
| `**bold**`, `*emphasis*`, `~~strike~~`, `==highlight==` | Styled text |
| `> `, `- `, three backticks, `[label](https://example.org)` | Zotero's built-in quote, list, code, and link rules |
| `$x_i$` with **Markdown shortcuts** on | Inline formula on the closing dollar |
| `$$` then Space in an empty paragraph | Display formula |
| `mk` | Start an inline formula immediately |
| `dm` in an empty paragraph | Start a display formula immediately |
| In math, `@a`, `sq`, `x/`, `//` | Alpha, square root, automatic fraction, or fraction template |
| `Tab` | Expand a manual snippet, jump to a placeholder, leave a pair, or leave math |
| In math, `pmat`, then `Tab`, `Enter`, `Shift+Tab` | Start a matrix, add a column, add a row, leave the matrix |
| `[[` or `[[@` | Search vault notes or switch to papers |
| `↑` / `↓`, `Enter` or `Tab`, `Esc` | Move through results, accept, or dismiss. Click to select. |

### LaTeX Suite snippets

The add-on reads literal snippets and variables from `.obsidian/plugins/obsidian-latex-suite/data.json`, supporting string triggers, bounded regular-expression captures, mode and priority flags, numbered tab stops, defaults, and visual selections. Typing, Markdown shortcuts, and links work while settings load, and suite shortcuts apply to new input once ready. Missing or unreadable files fall back to a small built-in set. JavaScript in the snippet list never runs. The add-on uses a built-in implementation when it recognizes the suite's `iden1`–`iden9` rule. External snippet files, arbitrary callbacks, complex regular expressions, linked editing of repeated placeholders, concealment, and full bracket colorization are unsupported. Reload the add-on after editing that file.

### Vault and paper search

Search indexes visible Markdown files in your vault. Regular search matches filenames, relative paths, and YAML aliases. Paper search matches citation key, title, author, and aliases of identifiable papers, so give each paper a distinct basename. Duplicate ordinary filenames insert a relative path, and picking an alias inserts `[[target|alias]]`. Selecting a result never edits or creates a target file.

## Reading and following wikilinks

The editor renders `[[Baseline Methods|baselines]]` inline as **baselines** (links with no alias show the target). Click the label to open a preview card showing **Obsidian note · Baseline Methods** and **Shown as baselines**, then click its title to open the file in Obsidian. Literal links, including `[[@paper]]`, keep their brackets and aliases in Zotero and exported Markdown. Turning off the corresponding **Wikilinks** setting reveals the raw text.

- On a literal wikilink, **Edit** selects the target and alias inside the brackets, and **Unlink** leaves the visible text (Zotero undo reverses it). With the caret in the label, press `Shift+Tab` to focus controls, `Esc` to dismiss them, or `Cmd/Ctrl+Enter` to open the note. `Cmd/Ctrl-click` opens it too.
- Existing Zotero hyperlinks keep their native popup with Edit and Unlink controls. Recognized targets include a unique vault filename, a vault-relative path, and `obsidian://open` links to that vault. Recognized hyperlinks export as wikilinks using their target and displayed text. Opening a note never rewrites its HTML, bare mentions stay plain text, and web or Zotero links keep normal behavior.
- Use vault-relative paths for duplicate filenames. Filenames are rechecked before opening a local note. Embeds, heading and block references, links split across formatting runs, and links inside code or equations fall outside inline display. If an existing export formats links differently, follow the [recovery steps](#automatic-export-and-recovery). Because link cards read a cached filename list, external renames can take a moment to show up on the next click. When a local lookup fails, times out, or finds no unique target, Zotero's native popup stays visible. Click away and select the link again to retry. Web and Zotero links skip local lookup.

## One-way export

Export runs locally inside Zotero from your first Zotero Integration format using a compatible single-file Nunjucks template. Export itself needs no running Obsidian window and never calls Zotero Integration's import command. Clicking a link title or **Open in Obsidian** may launch Obsidian. Edits made to the Markdown file in Obsidian never sync back into Zotero.

Select one regular item, child note, or child attachment in the library. Right-click it and choose **Obsidian Live Note** for manual commands. All three act on the parent item and work regardless of **One-way export**.

| Action | Trigger | Target | Scope and risk |
| --- | --- | --- | --- |
| Automatic export | Eligible native save | Matched file | Updates only the verified child-note section between two ordered persist blocks. Never creates the Markdown note automatically, though it can copy missing images and write local backups. |
| **Open in Obsidian** | Library item menu | Matched file | Opens the file in Obsidian via configured URI mode. Writes nothing. |
| **Create Obsidian Note…** | Library item menu (Cancel default) | Unmatched item with citekey | Creates one new Markdown file after confirmation. Stops on existing match, collision, or unsafe path. |
| **Refresh Entire Note from Zotero…** | Library item menu (Cancel default) | Matched file with citekey | Replaces **everything outside named persist blocks**, including metadata and personal text outside blocks. Verifies a backup before replacement and preserves the contents of named blocks byte-for-byte. |

### Configure export

Configure the **first export format** in Obsidian's Zotero Integration settings inside your chosen vault. The add-on reads `exportFormats[0]` from `.obsidian/plugins/obsidian-zotero-desktop-connector/data.json` on each export and never creates or changes those settings.

| Setting | Needed for |
| --- | --- |
| Template file path (`templatePath`) | Every export. Readable, nonempty template file in the vault. |
| Output file path template (`outputPathTemplate`) | Only **Create Obsidian Note…**. The add-on appends `.md` if omitted. Refresh and automatic export keep the matched file. |
| Image output folder template (`imageOutputPathTemplate`) | Required when any live child note contains an image, even if the template filters that note out. Image export also needs a valid citation key. |

Use vault-relative paths with no parent traversal, hidden directories, or symbolic links. Missing or invalid required settings stop before creating folders or writing files, with no guessed destinations. Fix the setting in Zotero Integration and retry.

### Automatic export and recovery

For automatic export, use exactly two distinct, named persist blocks in both the template and the existing Markdown file. Keep the names in the same order and place generated child notes between the blocks. Keep personal writing inside persist blocks. Automatic export updates only text between the end of the first block and the start of the second. Keep metadata and import dates outside that area. Automatic export leaves both personal blocks and the rest of the file alone. Opening or selecting an item can trigger a read-only export check.

- Matching prefers the parent's library and item key inside an **Open in Zotero** link before the first protected block, falling back to a unique citation key or configured MarkDB item-key pattern. Missing or ambiguous matches pause export. Give new notes a unique identifier such as an **Open in Zotero** link in the generated header for later matching.
- You can edit child notes normally at any time. When **One-way export** is on and you expect an existing matched note to update automatically on your first edit, look for **Verified** in the status line below the editor first. First read checks that the import area matches current rendered child notes (ignoring newline style and boundary blank lines). Timestamps alone never authorize replacement. Wait for **Exported** before quitting Zotero, and wait for Zotero to save before a manual export.
- The template receives saved child notes and their tags, so your template controls tag filtering. Include image references only from the notes you keep. Filtering out text can still leave an image in the export, and omitting a required image reference can stop export. Test with a disposable example and check both the Markdown and the image folder before using real notes. If you cannot exclude private images, keep **One-way export** off and skip manual creation and refresh for that item.
- Export copies missing images from Zotero when writing the note and leaves existing images in place. Restore missing source files before retrying.
- Manual full refresh can replace an unverified import area, so compare edits before confirming. The template and file must share at least one block name and list shared names in the same order. If the template emits exactly two blocks, both must match the existing file. Repair incomplete, nested, or duplicate markers first. With a verified baseline, refresh also checks the automatic export layout and can stop on external edits or removed children.
- **Paused** means review is needed. Back up personal edits, compare the import area against **Copy proposed text** when available, and reconcile only that area in Markdown with personal text inside a persist block. Run **Recheck** to compare again (**Recheck** never forces a write). For a missing note, import it in Obsidian or run **Create Obsidian Note…**. For deleted or empty children, restore them in Zotero or reconcile the Markdown file yourself. Avoid simultaneous edits. Another app can still change the file between the final check and replacement.
- Before replacing an existing file, the add-on verifies a full-file backup under `obsidian-live` in your Zotero profile (names start with library ID and parent item key). Backups stay local, hold private notes, and are never pruned automatically. To recover, turn off **One-way export** and compare the backup with your current file before restoring.

## Advanced

### Vault options

<details>
<summary>Config Editor and MarkDB matching options</summary>

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path in Zotero's Config Editor. Each option checks `extensions.zotero.obsidianlive.` first, then `extensions.zotero.mdbc.`. With **Use MarkDB** active, changing the inherited directory reloads the vault index and LaTeX settings and cancels queued exports and manual commands for the old directory. A local directory override takes precedence. Manual commands scan the vault on each run.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | Use `customfileregexp` with a case-insensitive regexp whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` matches filenames, `citekeyyaml` checks frontmatter, `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | Default YAML key is `citekey`. First regexp group identifies the Zotero item key. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Switch between vault-plus-relative-file and absolute-path addressing. Vault name defaults to folder name. |

</details>

### Template compatibility

<details>
<summary>Supported Nunjucks subset and sandbox limits</summary>

The local renderer supports a subset of Zotero Integration templates, supplying selected item fields, creators, tags, relations, attachment metadata, converted child notes, and referenced image annotations. Use `filterby`, `format`, and `{% persist "name" %}` blocks. Inspect a sample export before refreshing an entire note because templates can include private fields and local attachment paths.

Nunjucks, Moment, Turndown, and YAML bundle offline, and Zotero provides the native rich-text and math renderers. Templates execute in an unprivileged Gecko sandbox with serialized data. Only single-file templates work. External template loaders, PDF extraction, and OCR are unavailable.

</details>

## Further reading

See the [source repository](https://github.com/yaojie-shen/zotero-obsidian-live-note), [changelog](CHANGELOG.md), and [development and packaging guide](DEVELOPING.md).

## License

[MIT](LICENSE) © 2026 Yaojie Shen. Bundled dependencies retain their own licenses in `THIRD-PARTY-NOTICES.txt` inside the XPI.
