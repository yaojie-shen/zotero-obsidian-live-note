# Export to Obsidian

[Quick start](../README.md#try-it-in-zotero) · [Editing in Zotero](editing.md) · [Template settings](#set-up-export) · [Recovery](#automatic-export-and-recovery)

## Before you upgrade

If upgrading from 1.1.0 or earlier, save pending edits in the old sidebar or tabs first, resolve external-change warnings, and keep a copy of conflicting text. The old version handles shutdown, and once it closes the new version cannot recover a discarded buffer.

Version 1.2.2 passes all live child notes, including tagged notes, to your local template. If you rely on exclusions, turn off **One-way export** before upgrading and [check your filters](#automatic-export-and-recovery) before turning it back on.

**Was automatic export already on?** If the old version saved only the on/off setting, or if the saved approval no longer matches your setup, export stays off. After the [setup check](#check-the-setup-and-turn-on-export) passes, select the checkbox under **One-way export** again. If a saved approval still matches, Live Note rechecks it at startup and resumes automatically on success.

## Requirements

Choose your vault in **Zotero → Settings → Obsidian Live Note**. Select the folder containing `.obsidian`. Use an absolute POSIX path without symbolic links. You can also [inherit the directory from MarkDB-Connect](#vault-options).

This version was tested on Zotero 10.0.11 on macOS. The interface is available in English and Simplified Chinese. The manifest allows Zotero 7.0 through 10.x. The manifest range alone does not confirm support on other versions or operating systems. Native editing relies on internal Zotero 10 interfaces, and manual commands require Zotero’s MenuManager.

## Back up your vault

Automatic export and manual refresh replace existing Markdown. Before trying either, make a backup you know how to restore. If you use Git, commit the current state of your paper notes and attachments. Obsidian Git can do that from inside the vault. Check that the files you need are tracked and included in the commit. [Obsidian Git](https://github.com/Vinzent03/obsidian-git)

Use a test paper for your first export. Review the diff before using the same template on your library. If you want to recover after losing the device, also keep a copy off the device. Live Note’s local pre-write backups cover the files it replaces. Keep a separate backup of the whole vault. [Obsidian’s backup guide](https://help.obsidian.md/backup)

## One-way export

**Automatic export is off by default.** Leave it off to use the editor and vault links alone. To try automatic updates, [back up your vault](#back-up-your-vault) and [set up export](#set-up-export) with one test paper.

Turning off **One-way export** cancels pending automatic exports. Turning it back on does not replay those saves. Check the paper again before your next edit.

Export runs locally inside Zotero from your first Zotero Integration format using a compatible single-file Nunjucks template. Export itself needs no running Obsidian window and never calls Zotero Integration's import command. Clicking a link title or **Open in Obsidian** may launch Obsidian. Edits made to the Markdown file in Obsidian never sync back into Zotero.

With **One-way export** on, a document icon sits beside **…** in the formatting toolbar (or in the left slot when narrow). Hover or focus it for status and matched filename. A check means **Verified**, an up arrow means **Exported**, dots mean a check or save is pending, a question mark means a vault is needed, an exclamation mark means **Paused**, and a cross means failure. Click it (or use toolbar arrow keys and Enter) for details and recovery actions, then press `Esc` to return. When paused with **No match**, the panel offers **Create Obsidian Note…** (using the same confirmation dialog as the library menu) and refreshes status automatically after creation. When a read-only check finds saved changes waiting to be exported (**Changes pending the next native save.**), the panel offers **Export now** instead of conflict recovery. After a failure, fix the reported issue and choose **Recheck**.

When the panel shows **Open in Obsidian**, click the filename or the action below it to open the matched note. You can also hold `⌘` on macOS or `Ctrl` on Windows and Linux while clicking the toolbar icon. With the panel open, press `Tab` to focus the action and `Enter` to open the note. Zotero may ask you to confirm **Open Link** before switching apps. Opening a note checks the match again without changing the file or resuming a paused export. If the match has moved or become ambiguous, choose **Recheck** before trying again.

Select one regular item, child note, or child attachment in the library. Right-click it and choose **Obsidian Live Note** for manual commands. All three act on the parent item and work regardless of **One-way export**.

| Action | Trigger | Target | Scope and risk |
| --- | --- | --- | --- |
| Automatic export | Eligible native save | Matched file | Updates only the verified child-note section between the two named persist blocks. Never creates the Markdown note automatically, though it can copy missing images and write local backups. |
| **Open in Obsidian** | Library item menu | Matched file | Opens the file in Obsidian via configured URI mode. Writes nothing. |
| **Create Obsidian Note…** | Library item menu or `No match` toolbar panel (Cancel default) | Unmatched item with citekey | Creates one new Markdown file after confirmation and refreshes export status. Stops on existing match, collision, or unsafe path. |
| **Refresh Entire Note from Zotero…** | Library item menu (Cancel default) | Matched file with citekey | Replaces **everything outside named persist blocks**, including metadata and personal text outside blocks. Verifies a backup before replacement and preserves the contents of named blocks byte-for-byte. |

### Set up export

In Obsidian, open **Settings → Zotero Integration** in your chosen vault and configure the **first export format**. The add-on reads `exportFormats[0]` from `.obsidian/plugins/obsidian-zotero-desktop-connector/data.json` on each export and never creates, edits, or migrates those settings. It never falls back to a later format.

| Field | Needed for |
| --- | --- |
| Template file (`templatePath`) | Every export. Existing, nonempty Nunjucks template in the vault. |
| Output path (`outputPathTemplate`) | Only **Create Obsidian Note…**. Filename or template uniquely identifying the item (`.md` added if omitted). Refresh and automatic saves keep the matched file. |
| Image output folder (`imageOutputPathTemplate`) | Required when a child note included by the template contains an image. Image export also needs a valid citation key. |
| Image Base Name (`imageBaseNameTemplate`) | Prefix for PDF annotation screenshots. Defaults to `image` when empty or omitted. Templates such as `figure-{{citekey}}` work here. |

Use vault-relative paths with no hidden folders, trash, parent traversal, or symbolic links. Ensure the rendered filename passes your [Vault options](#vault-options) filter so future saves find it. Missing or invalid required settings stop writes with no guessed destinations. Fix the field and retry.

Keep the template in a single Nunjucks file. The setup check rejects `include`, `extends`, `import`, `from … import`, and unknown filters, even inside a persist block or a branch the sample skips.

For automatic export, use exactly two Nunjucks `persist` blocks with distinct names. The existing Markdown file must have the same names, capitalization and order as the rendered template. Keep both pairs of markers in the Markdown body, outside frontmatter and code examples. Existing names work without renaming.

The [export example](../README.md#take-notes-in-zotero-cite-papers-in-obsidian) uses `summary` and `ideas` to protect your outline and commentary. The template adds a **Reading notes** heading when the paper has child notes. Place the child-note loop and any required image embeds between the two blocks.

```jinja
{% persist "summary" %}{% endpersist %}

{% if notes.length %}
## Reading notes
{% for child in notes %}
{{ child.note }}
{% endfor %}
{% endif %}
{% for image in annotations %}![[{{ image.imageRelativePath }}]]{% endfor %}

{% persist "ideas" %}{% endpersist %}
```

The matching Markdown file has this layout.

```md
%% begin summary %%
Personal outline
%% end summary %%

## Reading notes

Generated child notes

%% begin ideas %%
Personal notes
%% end ideas %%
```

Automatic export updates only the bytes **after** `%% end summary %%` and **before** `%% begin ideas %%`. Keep metadata and import dates outside that area. Automatic export leaves both personal blocks and the rest of the file alone.

#### Prepare a test paper

Save a child note in Zotero, then import the paper into the same vault with Zotero Integration. By default, Live Note only considers filenames that start with `@` and end in `.md`, such as `@digit-classification.md`. The [filename filter](#vault-options) applies even when the file contains an **Open in Zotero** link.

Live Note prefers an inline **Open in Zotero** link that identifies the parent’s library and item key. Put it before the first protected block. Paragraphs, blockquotes, and callouts follow CommonMark rules. Links inside YAML, code blocks, or code spans cannot identify a file.

If the **Open in Zotero** link matches both the library and item key, Live Note can match an eligible file even when the citation key in its filename is out of date. A standalone item key found by a supported MarkDB pattern can identify only an item in your personal library. For a citation key alone to work, exactly one eligible file must match and the key must be unique across your personal and group libraries, ignoring case. Wrong item keys, conflicting library or item references, ambiguous targets, and missing matches stop automatic export.

#### Check the setup and turn on export

Open **Settings → Obsidian Live Note** in Zotero. The setup check is read-only.

- **Access and matching.** Live Note lists the vault, validates the active matching rules, and checks read and write permissions for the vault and the `obsidian-live` backup folder in your Zotero profile. If the backup folder doesn’t exist yet, it checks the profile folder instead.
- **Template.** Live Note creates a sample child note in memory with no tags or images and renders the first format’s template. The sample text must appear between the two protected blocks. A filter that excludes untagged notes can block setup. Passing this check cannot tell you which real notes or images your filters will include.

If the check fails, fix the reported issue and click **Recheck** in Settings. A successful check makes the checkbox available. To turn on **One-way export**, select **Update the matching import area when Zotero saves a note**.

Open the test paper’s child note. Hover over the document icon and confirm the filename and **Verified** status before editing. Live Note checks each paper’s match, protected blocks, generated text, and any required image paths and files separately. It checks the output path template only for **Create Obsidian Note…**.

If you change the vault (including through MarkDB), the active matching rules, the first export format, or its template, Live Note turns automatic export off when it detects the change. Review the new setup in Settings, click **Recheck**, and select the checkbox again. Verify the test paper before resuming edits.

### Automatic export and recovery

Opening or selecting an item can trigger a read-only export check. Keep personal writing inside persist blocks so automatic export and full refresh preserve it.

- If the filename is missing or unexpected, [check the filename filter and paper identifiers](#prepare-a-test-paper).
- You can edit child notes normally at any time. When **One-way export** is on and you expect an existing matched note to update automatically on your first edit, check the toolbar icon for **Verified** first. First read checks that the import area matches current rendered child notes (ignoring newline style and boundary blank lines). Timestamps alone never authorize replacement. Wait for **Exported** before quitting Zotero, and wait for Zotero to save before a manual export.
- All live child notes (including tagged notes) pass to your local template together, so your template controls tag filtering. Images belonging only to excluded notes are skipped. Keep each included note's text and image embeds in the generated area. For annotation images, emit `![[{{ image.imageRelativePath }}]]` for each `image` in `annotations`. Missing embeds or unclear filters can stop export. Test with a disposable example and check both the Markdown and the image folder before using real notes. If you cannot exclude private images, keep **One-way export** off and skip manual creation and refresh for that item.
- New PDF screenshots use the first format’s image folder and base name, the PDF page index and the rounded coordinates of the first rectangle. For example, page 8 at (17.7, 25.25) gives `image-8-x18-y25.png`. For compatibility with Zotero Integration 3.2.1, the first page uses its literal `undefined` page component. Pasted images keep their attachment keys.
- Live Note reuses matching screenshots and never overwrites existing images. If two annotations would share a name, the file contents disagree or the Zotero screenshot cache is missing, export pauses. Check the image and PDF before retrying. The template can use `imageBaseName`, `imageExtension` and `imageRelativePath`.
- If a previously generated section already links to a matching key-named screenshot, Live Note keeps that link. It never renames or deletes older files, which other notes may still use. Reimporting an older paper in Obsidian can still leave both names on disk.
- Manual full refresh can replace an unverified import area, so compare edits before confirming. The existing file and rendered template must share at least one complete block, with all shared names in the same order. An existing two-block note requires a matching pair in the template. A two-block template requires both names in the note. Without a verified baseline, manual refresh also supports a single block or more than two blocks. Those layouts do not enable automatic export. Manual creation and refresh use the [same export settings](#set-up-export). Repair incomplete, nested, or duplicate markers first. With a verified baseline, refresh also checks the automatic export layout and can stop on external edits or removed children.
- **Paused** means review is needed. Check for template changes or changes to which children the template includes. Back up personal edits, compare the import area against **Copy proposed text** when available, and reconcile only that area in Markdown with personal text inside a persist block. Click the document icon in the note toolbar and choose **Recheck** to compare this paper again. **Recheck** in Settings checks the overall setup. Neither button forces a write. For a missing note, import it in Obsidian or run **Create Obsidian Note…**. For deleted or empty children, restore them in Zotero or reconcile the Markdown file yourself. Avoid simultaneous edits. Another app can still change the file between the final check and replacement.
- Before replacing an existing file, the add-on verifies a full-file backup under `obsidian-live` in your Zotero profile (names start with library ID and parent item key). Backups stay local, hold private notes, and are never pruned automatically. To recover, turn off **One-way export** and compare the backup with your current file before restoring.

## Advanced

### Vault options

<details>
<summary>Config Editor and MarkDB matching options</summary>

**Use MarkDB** checks that MarkDB-Connect is enabled, its folder is a readable vault containing `.obsidian`, and the effective matching rules are valid. If the check fails, your selected folder stays in place. After correcting the problem, click **Use MarkDB** again. Switching to a different vault turns off automatic export. Search and links can work without an export template.

Configure MarkDB-Connect or set `extensions.zotero.obsidianlive.sourcedir` to an absolute vault path in Zotero's Config Editor. Each option checks `extensions.zotero.obsidianlive.` first, then `extensions.zotero.mdbc.`. With **Use MarkDB** active, changing the inherited directory reloads the vault index and LaTeX settings and cancels queued exports and manual commands for the old directory. A local directory override takes precedence. Manual commands scan the vault on each run.

| Option | Behavior |
| --- | --- |
| `filefilterstrategy`, `filepattern` | Default filenames start with `@` and end with `.md`. Use `customfileregexp` with a case-insensitive regexp whose first group captures the citekey. |
| `matchstrategy` | `citekeyregexp` matches filenames, `citekeyyaml` checks frontmatter, `zotitemkey` looks for item links. |
| `yamlkeyword`, `zotkeyregexp` | Default YAML key is `citekey`. First regexp group identifies the Zotero item key. |
| `obsidianresolvewithfile`, `obsidianvaultname` | Switch between vault-plus-relative-file and absolute-path addressing. Vault name defaults to folder name. |

</details>

### Template runtime and limits

<details>
<summary>Bundled template libraries and sandbox limits</summary>

Nunjucks, Moment, Turndown, YAML, and markdown-it are bundled offline. Zotero provides the native rich-text and math renderers. Templates execute in an unprivileged Gecko sandbox with serialized data. Inspect a sample export for private fields and local attachment paths before refreshing an entire note. Only single-file templates work. External template loaders, PDF extraction, and OCR are unavailable.

</details>
