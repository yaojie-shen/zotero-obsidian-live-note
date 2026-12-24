# Obsidian Live Note

**Obsidian Live Note** brings Obsidian-style editing and vault wikilinks to Zotero's native Notes panel. Take structured reading notes directly inside Zotero, and optionally export them one-way to your Obsidian paper notes.

<p align="center">
  <a href="assets/reader-note.png"><img src="assets/reader-note.png" width="850" alt="Zotero PDF reader beside a child note with a wikilink, a Question callout, and a task checkbox."></a>
</p>

## What you get

<table>
  <thead>
    <tr>
      <th width="50%" align="left">What you can do</th>
      <th width="50%">In Zotero</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td width="50%">
        <strong>Write in Markdown inside Zotero</strong>
        <p>Use familiar shortcuts for headings, highlights, and callouts directly in Zotero's Notes panel. Type <code>/question</code> and press <kbd>Enter</kbd> to insert a Question callout, or pick another block or callout type from the slash menu.</p>
        <a href="#try-it-in-zotero">Try it without a vault</a>
      </td>
      <td width="50%" align="center">
        <a href="assets/question-command.png"><img src="assets/question-command.png" width="410" alt="Typing /question in Zotero offers a Question callout."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Use alternate checkboxes</strong>
        <p>Mark list items with tasks, bookmarks, questions, or ideas. Type <kbd>-</kbd> <kbd>Space</kbd> <kbd>[</kbd> <kbd>b</kbd> <kbd>]</kbd> <kbd>Space</kbd> for a bookmark, or <code>- [ ]</code> for a standard task. All 22 markers work without a vault.</p>
        <a href="docs/editing.md#alternate-checkboxes">See all 22 markers</a>
      </td>
      <td align="center">
        <a href="assets/checkbox-bookmark.png"><img src="assets/checkbox-bookmark.png" width="410" alt="Bookmark checkbox in a Zotero note, with key hints: - Space, then [b] Space."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Enter formulas with <a href="https://github.com/artisticat1/obsidian-latex-suite">LaTeX Suite</a> shortcuts</strong>
        <p>Expand math shortcuts as you type using built-in triggers such as <kbd>mk</kbd> for inline math and <kbd>x/</kbd> for fractions, pressing <kbd>Tab</kbd> to jump between placeholders. Connect a vault to reuse your own supported LaTeX Suite snippets.</p>
        <a href="docs/editing.md#latex-suite-snippets">See formula shortcuts</a>
      </td>
      <td align="center">
        <a href="assets/latex-suite.png"><img src="assets/latex-suite.png" width="410" alt="Inline fraction x/255 in Zotero, with key hints: mk, x/, 255, then Tab twice."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Link notes across your vault</strong>
        <p>Type <code>[[</code> to search note titles and aliases in your vault, or <code>[[@</code> to find paper notes. Click any rendered link to open it in Obsidian, and see exported notes appear in Obsidian's Backlinks.</p>
        <a href="#connect-your-vault">Connect your vault</a>
      </td>
      <td align="center">
        <a href="assets/link-completion.png"><img src="assets/link-completion.png" width="410" alt="Vault wikilink autocomplete menu triggered by typing [[ in Zotero."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Export reading notes one-way</strong>
        <p>Enable one-way export to update the matching paper note in Obsidian whenever Zotero saves. The toolbar document icon shows live status (Verified, Exported, or Paused) and lets you open, create, or recheck the matched note.</p>
        <a href="#send-reading-notes-to-obsidian">Set up one-way export</a>
      </td>
      <td align="center">
        <a href="assets/export-status.png"><img src="assets/export-status.png" width="410" alt="Toolbar document icon in Zotero showing Obsidian one-way export status as Exported for @digit-classification.md."></a>
      </td>
    </tr>
  </tbody>
</table>

### Take notes in Zotero, cite papers in Obsidian

Export runs your [Zotero Integration](https://github.com/community-archive/obsidian-zotero-integration) template locally and replaces only the section between its `persist` blocks, leaving your own notes untouched.

<p align="center">
  <a href="assets/export-workflow.svg">
    <picture>
      <source media="(max-width: 740px)" srcset="assets/export-workflow-mobile.svg">
      <img src="assets/export-workflow.svg" width="850" alt="One-way export workflow from a Zotero child note to an Obsidian paper note and inline citations.">
    </picture>
  </a>
</p>

## Install

Tested with Zotero 10.0.11 on macOS. The interface supports English and Simplified Chinese.

> [!IMPORTANT]
> **Upgrading?** [Save pending edits and review your filters](docs/export.md#before-you-upgrade) first. Starting in 1.2.2, all live child notes (including tagged notes) are passed to your template. If automatic export was on previously, it stays off until re-confirmed in Settings for your current setup.

1. Download [`zotero-obsidian-live-note.xpi`](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/download/v1.2.3/zotero-obsidian-live-note.xpi) from [GitHub Releases](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/tag/v1.2.3).
2. In Zotero, open **Tools → Plugins**, click the gear icon, choose **Install Plugin From File**, and select the downloaded XPI.

To [build from source](DEVELOPING.md) with Node.js 24 or later, run the commands below from the repository root and install `dist/zotero-obsidian-live-note.xpi` using step 2:

```sh
npm ci --ignore-scripts
npm run build
```

## Quick start

### Try it in Zotero

**One-way export is off by default.** You can try the editor immediately without connecting a vault or installing any Obsidian plugins.

Open any paper in Zotero (in the library or PDF reader) and create a **child note** in the yellow **Notes** panel. Type the shortcuts directly; pasting uses Zotero's own formatting rules:

- `# ` followed by a title and Enter creates a heading.
- `/question` and Enter inserts a Question callout (press Enter twice to exit).
- `- ` then `[ ] ` creates a task checkbox; `- ` then `[b] ` creates a bookmark marker.
- `$x_i$` followed by Space, or `mk` for LaTeX Suite triggers, enters inline math.

Zotero still handles rich-text storage, citations, annotations, undo, and autosave. See the [editing guide](docs/editing.md) for all shortcuts, slash commands, callout types, and alternate checkboxes.

### Connect your vault

Connecting a vault enables wikilink search, clickable links that open in Obsidian, and your vault's LaTeX Suite snippets. Zotero Integration is not required.

1. Open **Settings → Obsidian Live Note** in Zotero.
2. Select your vault root folder (the folder containing `.obsidian`), or enable **Use MarkDB** to inherit the vault and matching rules from [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect). Click **Clear** at any time to disconnect the vault and use the editor standalone without any Obsidian integration.

In a child note, type `[[` to search filenames and aliases, or `[[@` to find paper notes named `@citekey.md`, then choose a result with the arrow keys and Enter. Inserting a link never modifies the target note. Click a link label and then its title to open the note in Obsidian, or use an [alias](docs/editing.md#reading-and-following-wikilinks) such as `[[Note title|short label]]`.

### Send reading notes to Obsidian

Export is strictly **one-way (Zotero → Obsidian)**. Live Note reads the first export format configured in [Zotero Integration](https://github.com/community-archive/obsidian-zotero-integration) and runs that template locally inside Zotero, even when Obsidian is closed. Edits made in Obsidian stay in Obsidian.

> [!WARNING]
> **Back up your vault before enabling export.** Automatic export replaces the generated section of a matched paper note, and **Refresh Entire Note from Zotero…** replaces everything outside named `persist` blocks. Commit your notes and attachments with Git (or [Obsidian Git](https://github.com/Vinzent03/obsidian-git)) and test on one paper first. See the [backup and recovery guide](docs/export.md#back-up-your-vault).

Automatic export only updates **existing** matched paper notes; saving a child note never creates a new Markdown file on its own.

- **No paper note yet?** Import the paper with Zotero Integration, or [configure your template and output path](docs/export.md#set-up-export) and click **Create Obsidian Note…** in the `No match` toolbar panel (or right-click the item in Zotero → **Obsidian Live Note → Create Obsidian Note…**).
- **Already have a paper note?** Verify that your template and note use two matching named `persist` blocks ([setup details](docs/export.md#set-up-export)). Keep personal writing inside those blocks; automatic export updates only the section between them.

To enable automatic export and verify it on a test paper:

1. Open **Settings → Obsidian Live Note**. Live Note runs a read-only setup check; if it reports an issue, fix it and click **Recheck**. Once it passes, select the checkbox under **One-way export**.
2. Open the test paper's child note and hover over the document icon in the note toolbar. Confirm the matched filename and wait for **Verified** before editing.
3. Make a small edit, wait for Zotero to save, and confirm the status updates to **Exported**.

If export becomes **Paused**, [review the diff](docs/export.md#automatic-export-and-recovery) and choose **Recheck** from the document icon. Manual right-click commands (**Open in Obsidian**, **Create Obsidian Note…**, **Refresh Entire Note from Zotero…**) work even when automatic export is off.

## Companion plugins

Live Note runs in Zotero and needs no companion plugins for editing or vault wikilinks. For the full import, export, and citation workflow, it works alongside these plugins:

| Plugin | Runs in | Role |
| --- | --- | --- |
| [Zotero Integration](https://github.com/community-archive/obsidian-zotero-integration) | Obsidian | Required for export. Imports papers and defines the Markdown template; Live Note reads its first export format. |
| [Better BibTeX](https://retorque.re/zotero-better-bibtex/) | Zotero | Used by Zotero Integration for import. Live Note also accepts Zotero's native citation keys when matching notes. |
| [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect) | Zotero | Optional. Enable **Use MarkDB** in Live Note to reuse its vault path and matching rules. |
| [Pandoc Reference List](https://github.com/community-archive/obsidian-pandoc-reference-list) | Obsidian | Optional. Renders `[[@citekey]]` links as inline citations in Reading View and shows references in the sidebar. |

## Limits

- Editor enhancements apply to child notes in the library and PDF reader. Standalone notes and separate note windows use Zotero's default editor.
- Live Note supports selected Obsidian syntax and LaTeX Suite snippets; it does not run Obsidian plugins inside Zotero. Some rich-text formatting, such as custom colors and table layouts, may be lost on export.
- Vault access requires an absolute POSIX path without symbolic links. See [vault matching options](docs/export.md#vault-options) and [template limits](docs/export.md#template-runtime-and-limits).

## Documentation

- [Editing guide](docs/editing.md): Markdown shortcuts, slash commands, math, callouts, alternate checkboxes, and wikilinks
- [Export and recovery](docs/export.md): template layout, setup checks, backups, pause recovery, and vault matching rules
- [Changelog](CHANGELOG.md)
- [Development and packaging](DEVELOPING.md)

## License

[MIT](LICENSE). Third-party licenses are included in `THIRD-PARTY-NOTICES.txt` inside the XPI.
