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

Zotero keeps control of the native toolbar, note attachments, citations, annotation navigation, and autosave. Disabling a shortcut leaves Zotero's own input rules active and preserves saved formatting. Other settings can still protect source text. There is no general Obsidian plugin runtime, and Markdown conversion is intentionally limited and may drop rich-text details such as table layouts and custom colors.

| Input | Result |
| --- | --- |
| `##` then Space at the start of a paragraph | Level 2 heading. Type the title, then press Enter for a new paragraph. |
| `**bold**`, `*emphasis*`, `~~strike~~`, `==highlight==` | Styled text |
| `> `, `- `, three backticks, `[label](https://example.org)` | Zotero's built-in quote, list, code, and link rules |
| `\$` | Literal dollar, for example `\$25` |
| `$x_i$` then Space | Inline formula |
| `$$` then Space in an empty paragraph | Display formula |
| `mk` | Start an inline formula immediately |
| `dm` in an empty paragraph | Start a display formula immediately |
| In math, `@a`, `sq`, `x/`, `//` | Alpha, square root, automatic fraction, or fraction template |
| `Tab` | Expand a manual snippet, jump to a placeholder, leave a pair, or leave math |
| In math, `pmat`, then `Tab`, `Enter`, `Shift+Tab` | Start a matrix, add a column, add a row, leave the matrix |
| `[[` or `[[@` | Search vault notes or switch to papers |
| `↑` / `↓`, `Enter` or `Tab`, `Esc` | Move through results, accept, or dismiss. Click to select. |

### Slash commands

At the start of a paragraph or heading, after a hard line break, or after whitespace, type `/` with no selection. Keep typing to filter in English. For example, type `/h2` and press Enter to turn the current paragraph into a second-level heading. Use ↑ and ↓ to move, then Enter to apply, or point and click. Esc keeps the literal text. Undo restores the query.

| Example filters | Native action |
| --- | --- |
| `/h1`, `/h2`, `/h3`, `/paragraph` | Change heading level or return a heading to a paragraph |
| `/ul`, `/ol`, `/quote` | Wrap one top-level paragraph in a bullet list, numbered list or quote |
| `/callout`, `/tip`, `/tldr`, `/warning` | Start a callout with a title and keep existing text as the body |
| `/code` | Convert the current text block to a code block |
| `/inline`, `/display` | Enter inline math at the caret or display math on an otherwise empty paragraph |
| `/wiki`, `/paper` | Start the corresponding `[[` or `[[@` completion with a configured vault and that search enabled |

The menu omits incompatible conversions, such as turning a paragraph with an image into a heading. Block commands affect the entire block. Inline math and link commands replace only the query. For a query with no match, Enter keeps its usual editor behavior. Moving the caret, deleting the slash, leaving the editor or scrolling away dismisses the menu. During IME composition it hides until text is committed.

The menu ignores slashes inside words, native links, code and formulas, as well as pasted triggers. An absolute path beginning with `/` can initially open the menu. Continue typing a path separator or press Esc to keep it literal. Filters are single words of up to 32 English letters or digits. In **Settings → Obsidian Live Note → Native child notes**, turn off **Slash command menu** independently of Markdown shortcuts, LaTeX snippets and export.

### Dollars and formulas

Zotero controls manual math input, even with the add-on’s Markdown shortcuts off. On Zotero 10.0.11 the closing dollar in `$x+y$` or `$2+3$` still leaves text. A following space or punctuation converts the pair and keeps the character. More precisely, the trigger is a character outside ASCII letters, digits and underscore. Enter or an arrow key immediately after the pair can also convert it. A following `a` or `2` leaves it as text. These rules also apply when you return to existing text.

For display math, start an empty paragraph with `$$`, press Space, then type the formula. The second dollar alone does not create a formula. Pasting uses Zotero’s own paste rules. Pasting `$$x+y$$` or a multiline block can leave plain text. Use `dm` or the display command to start the equation before pasting its contents.

Escape each literal dollar with one backslash, as in `Cost \$25 then $a+b$`. The backslash stays in the note and in Markdown. An odd number of backslashes escapes the dollar. The add-on guards escaped endpoints from Zotero’s follow-up conversion, including inside inline code, when any of Markdown shortcuts, snippets, slash commands or link search is enabled. The add-on’s emphasis shortcuts leave subscripts such as `$x_i+y_j$` to Zotero. Zotero otherwise uses the nearest pair, even across prose or an earlier closing delimiter. For example, typing a space after the final dollar in `$x$ text $` can turn the intervening text into a formula. Use separate paragraphs or the math commands to avoid ambiguity.

Slash and wiki completion pause inside unfinished dollar spans and backtick code. For example, `$25` opens source just like `$x`, while `\$25` leaves completion available. Delimiters in completed wikilinks, native links, code or math nodes do not affect later plain text.

### Callouts and task markers

Choose **Callout** next to **Quote** and press Enter to start a note callout. Use → or click › for more types, or type a type or alias directly. For example, `/cite` creates a quote callout and `/quote` still starts an ordinary quote. Type over the displayed type name to add your own title. Press Enter to reach the body. Press Enter again on an empty final body paragraph to continue outside one level. Shift+Enter inserts a line break.

For existing text, put the caret in a paragraph or a plain quote, or select sibling paragraphs, then choose **Format Text → Callout** and a type. The original blocks become the body. In a callout body, use `/callout` in a separate paragraph to nest one. Click the title icon to switch types, choose a folding default, or turn the block back into a quote or regular blocks. Press Esc to dismiss the picker. Backspace at the beginning of the title removes the callout marker. If the remaining text starts with another marker such as `[!tip] Literal`, **Plain quote** is disabled to protect that text. Choose **Unwrap** or use Backspace at the title edge to keep the marker literal. Undo restores the callout.

Type `> ` to start a native quote. Begin its first paragraph with `[!tldr] Title` to show a teal abstract callout. Replace `Title` with your own text or leave it out to show the type name. Existing and nested quotes use the same [Obsidian callout types and aliases](https://help.obsidian.md/callouts). Unrecognized types use the note style. Use `[!tip]+` for an initially expanded callout or `[!tip]-` for a collapsed one. Click the chevron or focus it and press Space or Enter. Entering the body by typing, moving the caret or navigating search results opens any enclosing folds. Collapsing over a selection moves the caret to the end of the title. Folding is local to the open editor. Reopening uses the sign in the note.

Type `- ` to start a native bullet list, then type a marker and a space before the text. For example, `[b] Read later` shows an amber bookmark. All 22 [Minimal checklist markers](https://minimal.guide/checklists) are supported. Case matters, so `[i]` means information and `[I]` means idea. After typing `- [l]` the location icon leaves a blinking text caret beside it. Type Space to separate the marker from its label, then continue typing. The caret also works before the space. With no separator, text such as `[l]word` stays literal. Click an icon to select the character between the brackets, then type its replacement. Use Space for an empty checkbox. Nothing toggles automatically. Numbered lists keep their numbers and export literal brackets. A nested bullet can still have a task marker.

Keep the marker itself in one plain text run, followed by whitespace or the end of the line. You can format the title or task text separately. A bold, linked, code-formatted or split marker stays visible as source. To edit the source directly, turn off **Obsidian callouts** or **Minimal task markers** in **Settings → Obsidian Live Note → Native child notes**. Turning off callouts also removes their commands and editing shortcuts. Opening a note or toggling either setting leaves existing content untouched. While **Minimal task markers** is on, typing a straight quote after the initial `[` of a bullet keeps it straight, and typing the first prose star after `[*]` keeps the marker intact. These protections apply even when **Markdown shortcuts** is off. Both task and callout display settings protect their own leading markers when you finish a Markdown link such as `[paper](https://example.org)`. When you finish a link after a marker, only the last complete label and target are converted. Earlier raw text stays literal. An incomplete or ambiguous destination keeps the closing parenthesis as typed. The markers stay in Zotero and are preserved on Markdown export. If the old export contains escaped brackets, follow the export recovery instructions below before changing it.

With **Preview math while typing** on, callout prose can also display simple inline source such as `$f$` and `$h_{seg}$` in math italics with a subscript. This is a visual aid for a single letter with an optional braced alphanumeric subscript within one text run. Use native math for more complex TeX. Opening a note leaves the source unchanged.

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

When one-way export is enabled, the document icon sits beside **…** or in the free slot on the left in a narrow toolbar. Hover or focus it to see the current status and matched filename when available. A check means **Verified**, an up arrow means **Exported**, and dots mean a check or save is pending. A question mark means a vault is needed. An exclamation mark indicates a pause and a cross indicates a failure. Click the icon or use the toolbar arrow keys and Enter for details and recovery actions. Press Esc to return to where you were. After a failure, fix the reported problem and use **Recheck**.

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
| Image output folder template (`imageOutputPathTemplate`) | Required for images in the child notes you include. Image export also needs a valid citation key. |

Use vault-relative paths. Avoid leading or trailing spaces in any path component, hidden files or folders, parent traversal, and symbolic links. Missing or invalid required settings stop before creating folders or writing files, with no guessed destinations. Fix the setting in Zotero Integration and retry.

### Automatic export and recovery

Put two distinct, named `{% persist "name" %}` blocks in your template and generate the child notes between them. For automatic export, the template must render exactly those two blocks, and the Markdown file must have the same names in the same order. Literal marker text in a child note won't work. Keep personal writing inside the blocks, outside YAML and code examples. Only the text between the end of the first block and the start of the second updates automatically. Keep metadata and import dates outside that area.

- **Identify the file.** Put one inline Markdown **Open in Zotero** link with the parent's literal library and item URI before the first block. The link can sit in a paragraph, blockquote, or callout. Use fenced code blocks for examples. The matcher follows CommonMark for lists, blockquotes, and code, so check the indentation of nested examples. Links inside code blocks, code spans, or YAML don't identify the file. HTML anchors, reference definitions, and item keys or Zotero links in YAML can flag conflicts or duplicates. None of these establish a match on their own. Matching prefers that link, then tries a unique citation key or a configured MarkDB item-key pattern. Use a single citation key in YAML. Lists, conflicting fields, and ambiguous matches can pause export. A custom filename filter limits which files can match, even by link.
- **Choose what to include.** Check tags before reading each child's `note` and emit each included body once. Use each annotation's `imageRelativePath` in a wiki embed and keep attachment embeds in their original child note. Images belonging only to skipped children need no image folder. Changing a filter doesn't delete old exports or images. Test both the Markdown and the image folder with disposable notes before exporting private material.
- **Wait for verification.** Opening or selecting an item can trigger a read-only check. Look for **Verified** on the toolbar icon before your first edit. The check compares the import area with the rendered notes, ignoring newline style and blank lines at the edges. A timestamp alone never authorizes replacement. Wait for **Exported** before quitting Zotero, and let Zotero save before a manual export.
- **Review changes.** After a template, matching rule, or image folder change, the previous verification may no longer apply. Removing or filtering out a previously exported child can also pause export. Check which children the filter selects, especially when two notes have identical text. If you see **Paused**, back up your edits and compare the import area with **Copy proposed text** when available. Restore missing content in Zotero or reconcile that area in Markdown yourself. Run **Recheck** to compare again without forcing a write. A read-only check lasts for this session. After a restart, the add-on uses the last comparison saved with an export.
- **Check the destination.** The add-on rechecks matches and image files before writing. It copies missing images when writing the note. It can reuse an intact vault copy when the cache is unavailable. If the vault copy differs from the available source, compare and restore the right file before retrying. Avoid simultaneous edits. Another app can still change a file between the final check and replacement.
- **Create or refresh deliberately.** For a missing note, import it in Obsidian or run **Create Obsidian Note…**. Create can use other layouts. A full refresh can replace an unverified import area. Compare edits before confirming. The template and file must share at least one block name and list shared names in the same order. If the template renders two blocks, both names must appear in the file. An existing two-block layout needs the matching pair. Repair incomplete, nested, or duplicate markers first. Refresh stops if YAML repair would change protected text. With a verified baseline, it also checks the automatic layout and can stop on external edits or removed children.
- **After an interrupted export**, inspect the Markdown before retrying. It may already have changed even if saving the comparison in your Zotero profile failed. If the file matches the intended export, use **Recheck** before editing again. If it stays paused, compare the file, saved children, and template with your backup.
- **Recover a backup.** Before replacing an existing file, the add-on verifies a full-file backup under `obsidian-live` in your Zotero profile (names start with library ID and parent item key). Backups stay local, hold private notes, and are never pruned automatically. To recover, turn off **One-way export** and compare the backup with your current file before restoring.

## Advanced

### Vault options

<details>
<summary>Config Editor and MarkDB matching options</summary>

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path in Zotero's Config Editor. Each option checks `extensions.zotero.obsidianlive.` first, then `extensions.zotero.mdbc.`. With **Use MarkDB** active, changing the inherited directory reloads the vault index and LaTeX settings and cancels queued exports and manual commands for the old directory. A local directory override takes precedence. Manual commands scan the vault on each run.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | Use `customfileregexp` with a case-insensitive regexp whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` matches filenames, `citekeyyaml` checks frontmatter, `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | The default YAML key is `citekey`. For MarkDB item matching, capture the item key in the first group. Match the original Markdown spelling, including heading or emphasis marks. Only plain header text or a literal inline destination in the form `[label](URL)` can supply a key. A title or label alone cannot identify the file. If your pattern captures a key in a label and the same link points to that key, the add-on checks for conflicts and duplicates. This check also covers titled links, encoded addresses and unused reference definitions. An unqualified key can identify a personal library item only. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Switch between vault-plus-relative-file and absolute-path addressing. Vault name defaults to folder name. |

</details>

### Web item ownership

With MarkDB item-key matching, a personal Zotero web item URL must agree with the current Zotero account and the exact item key. A group URL must agree with the group ID and key. If matching pauses, check the account in Zotero and inspect the header for links to other accounts or groups, including unused reference definitions. A matching key alone cannot resolve conflicting owners. Local **Open in Zotero** links without web ownership evidence work without signing in.

### Template compatibility

<details>
<summary>Supported Nunjucks subset and sandbox limits</summary>

The local renderer supports a subset of Zotero Integration templates, supplying selected item fields, creators, tags, relations, attachment metadata, converted child notes, and referenced image annotations. Use `filterby`, `format`, and `{% persist "name" %}` blocks. Filtering by body text, relying on a child's position, or transforming the body can prevent verification. Inspect a sample export before refreshing an entire note because templates can include private fields and local attachment paths.

Nunjucks, Moment, Turndown, YAML, markdown-it, and parse5 bundle offline, and Zotero provides the native rich-text and math renderers. Templates execute in an unprivileged Gecko sandbox with serialized data. Only single-file templates work. External template loaders, PDF extraction, and OCR are unavailable.

</details>

## Further reading

See the [source repository](https://github.com/yaojie-shen/zotero-obsidian-live-note), [changelog](CHANGELOG.md), and [development and packaging guide](DEVELOPING.md).

## License

[MIT](LICENSE) © 2026 Yaojie Shen. Bundled dependencies retain their own licenses in `THIRD-PARTY-NOTICES.txt` inside the XPI.
