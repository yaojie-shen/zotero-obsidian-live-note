# Obsidian Live Note

**Obsidian Live Note** brings Obsidian-style typography, Markdown shortcuts, callouts, and wikilinks to Zotero’s native Notes panel. Take notes as you read without switching apps. When you draft in Obsidian, link back to those notes and cite the papers you read.

<p align="center">
  <a href="assets/reader-note.png"><img src="assets/reader-note.png" width="850" alt="A sample PDF shows a 28 × 28 handwritten digit and the values of nine highlighted pixels. Beside it, a Zotero note links to Image classification and asks why the model predicted 8."></a>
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
        <strong>Write like you’re in Obsidian</strong>
        <p>Stay in Zotero and use familiar shortcuts to create styled headings, highlights, and callouts. Type <code>/question</code> and press <kbd>Enter</kbd> to add a Question callout for “Why did the model read a handwritten 3 as an 8?”</p>
        <a href="#try-it-in-zotero">Try it without a vault</a>
      </td>
      <td width="50%" align="center">
        <a href="assets/question-command.png"><img src="assets/question-command.png" width="410" alt="Typing /question in Zotero offers a Question callout."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Use alternate checkboxes</strong>
        <p>Type <kbd>-</kbd> <kbd>Space</kbd> <kbd>[</kbd> <kbd>b</kbd> <kbd>]</kbd> <kbd>Space</kbd> to mark the original pixel values with a bookmark. Use <code>- [ ]</code> for the follow-up task. All 22 markers work without a vault.</p>
        <a href="docs/editing.md#alternate-checkboxes">See all 22 markers</a>
      </td>
      <td align="center">
        <a href="assets/checkbox-bookmark.png"><img src="assets/checkbox-bookmark.png" width="410" alt="The note shows an amber bookmark beside Figure 1. The blue tutorial panel says to press minus and Space for a bullet, then type [b] and press Space to mark it as a bookmark."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Enter formulas with <a href="https://github.com/artisticat1/obsidian-latex-suite">LaTeX Suite</a> shortcuts</strong>
        <p>In the Zotero editor, type <kbd>mk</kbd> to start inline math, <kbd>x/</kbd> to make a fraction, then <kbd>255</kbd> for the denominator. Type the keys in order without spaces. Press <kbd>Tab</kbd> twice to return to text. This sequence uses the built-in shortcuts. You can also connect a vault to reuse supported LaTeX Suite snippets.</p>
        <a href="docs/editing.md#latex-suite-snippets">See the formula shortcuts</a>
      </td>
      <td align="center">
        <a href="assets/latex-suite.png"><img src="assets/latex-suite.png" width="410" alt="Zotero previews x over 255. The blue tutorial panel says to type mk to start inline math, x slash to make a fraction, and 255 to fill the denominator. Press Tab twice to return to text."></a>
      </td>
    </tr>
    <tr>
      <td>
        <strong>Find the paper again by topic</strong>
        <p>Type <code>[[Ima</code> and select <strong>Image classification</strong> from your vault. Once the paper note is exported, it appears in that topic’s backlinks in Obsidian.</p>
        <a href="#link-the-paper-to-your-vault">Connect your vault</a>
      </td>
      <td align="center">
        <a href="assets/link-completion.png"><img src="assets/link-completion.png" width="410" alt="Vault search results for [[Ima with Image classification selected."></a>
      </td>
    </tr>
  </tbody>
</table>

### Take notes in Zotero, cite papers in Obsidian

With [one-way export](#send-reading-notes-to-obsidian) enabled, Live Note converts your saved Zotero notes to Markdown. It uses your [Zotero Integration](https://github.com/community-archive/obsidian-zotero-integration) template to update the matching paper note in Obsidian. In the example below, Live Note updates only the **Reading notes** section of `@digit-classification.md`. Your outline and ideas stay in place.

<p align="center">
  <a href="assets/export-workflow.svg">
    <picture>
      <source media="(max-width: 740px)" srcset="assets/export-workflow-mobile.svg">
      <img src="assets/export-workflow.svg" width="850" alt="Zotero saves a question about a handwritten 3. The template puts the question and its Image classification link under Reading notes in @digit-classification.md. In Image classification.md, Source Code shows the two paper links. Reading View shows [1] and [2] with Pandoc Reference List and IEEE style.">
    </picture>
  </a>
</p>

Open `Image classification.md` in Obsidian. The exported `[[Image classification]]` link has added the paper to **Backlinks**. As you write, type `[[@digit-classification]]` to link back to the paper. With [Pandoc Reference List](https://github.com/community-archive/obsidian-pandoc-reference-list) configured, that same link can appear as `[1]` in Reading View. [Set up numbered citations](#show-numbered-citations-in-obsidian)

## How the plugins work together

Live Note runs in **Zotero**, where you read and write. For the full workflow, use **Zotero Integration** to create the paper note in Obsidian. Live Note can then reuse that template to update the reading notes as you edit.

| Plugin | Where it runs | When to use it |
| --- | --- | --- |
| Zotero Integration | Obsidian | Import a paper into your vault and define its Markdown template. Live Note uses the first export format configured there for one-way export. [Zotero Integration](https://github.com/community-archive/obsidian-zotero-integration) |
| Better BibTeX | Zotero | Zotero Integration uses it for its import workflow. Live Note also accepts Zotero’s native citation key when matching a paper to its Markdown file. [Better BibTeX](https://retorque.re/zotero-better-bibtex/) |
| Pandoc Reference List | Obsidian | Optional. Format paper links as inline citations and show the cited references in the sidebar. [Pandoc Reference List](https://github.com/community-archive/obsidian-pandoc-reference-list) |
| MarkDB-Connect | Zotero | Optional. If you already use it to find your paper notes, turn on **Use MarkDB** in Live Note to reuse its vault and matching settings. [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect) |

Point Live Note and Zotero Integration at the same vault and import one test paper with a compatible template. Follow the export setup steps to turn on automatic updates and verify the test paper before editing it. [Connect your vault](#link-the-paper-to-your-vault) · [Set up export](#send-reading-notes-to-obsidian)

## Install

This guide covers **Obsidian Live Note 1.2.2**, tested with Zotero 10.0.11 on macOS. The interface supports English and Simplified Chinese.

> [!IMPORTANT]
> **Upgrading?** [Save pending edits and review your filters](docs/export.md#before-you-upgrade) first. Version 1.2.2 passes all live child notes, including tagged notes, to your template. If export was on, you’ll need to turn it on again unless the saved approval matches your current setup.

1. Download [`zotero-obsidian-live-note.xpi`](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/download/v1.2.2/zotero-obsidian-live-note.xpi) from [GitHub Releases](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/tag/v1.2.2).
2. In Zotero, open **Tools → Plugins**, click the gear, choose **Install Plugin From File**, and select the downloaded XPI.

To [build from source](DEVELOPING.md) with Node.js 24 or later, run these commands from the repository root and install `dist/zotero-obsidian-live-note.xpi` using step 2.

```sh
npm ci --ignore-scripts
npm run build
```

## Try it in Zotero

**One-way export is off by default.** You can try the editor without a vault or any Obsidian plugins.

Pick a test paper that has no Markdown file yet. Open its PDF and create a *child note* in the yellow **Notes** panel. This note belongs to the paper and also appears in the library’s **Notes** section.

Type the shortcuts by hand. Pasting uses Zotero’s own formatting rules.

1. Type `# Digit classification` and press Enter.
2. Type `/question` and press Enter. Type *Why did the model predict 8?* and press Enter again.
3. In the callout, write *The input is a 3. Check the gap on the left.* Press Enter twice to leave the callout.
4. Type `-`, press Space, then type `[ ] Check the image after resizing.` to add a task.

Zotero keeps the note as rich text and handles citations, annotations, undo, and autosave. Try `$x_i$` followed by Space for a formula. The [editing guide](docs/editing.md) covers more shortcuts, LaTeX Suite snippets, and alternate checkboxes.

## Link the paper to your vault

In **Settings → Obsidian Live Note**, choose the vault folder containing `.obsidian`, or select **Use MarkDB** to inherit it from MarkDB-Connect. Vault search and links work without Zotero Integration. Type `[[` to search filenames and aliases or `[[@` to find paper notes named `@citekey.md`.

For this example, first make sure `Image classification.md` exists in Obsidian. In Zotero, add a line below the heading, type `[[Ima`, select **Image classification** with the arrow keys, and press Enter.

Selecting a result inserts the link without changing the target file. Click the label and then the title to open it in Obsidian. To shorten the label, use an [alias](docs/editing.md#reading-and-following-wikilinks) such as `[[Image classification|classification]]`.

## Send reading notes to Obsidian

**Export is one-way, from Zotero to Obsidian.** Live Note reads the first export format in **Zotero Integration**, a separate Obsidian plugin. It runs the template locally, even when Obsidian is closed. Edits in Obsidian stay in Obsidian.

> [!WARNING]
> **Back up your vault before enabling export.** Saving in Zotero replaces the generated section of the matched Markdown file. **Refresh Entire Note from Zotero…** replaces everything outside named protected blocks. Use Git or Obsidian Git to commit your current notes and attachments before the first export. Try one paper first and review the diff. [Obsidian Git](https://github.com/Vinzent03/obsidian-git) · [Backup and recovery guide](docs/export.md#back-up-your-vault)

- **Keeping a paper in Zotero only?** Leave automatic export off. Saving a child note never creates a new Markdown file.
- **No paper note yet?** Wait for Zotero to save, then import the paper with Zotero Integration. Or [configure a template and output path](docs/export.md#set-up-export) and right-click a paper with a citation key in Zotero. Choose **Obsidian Live Note → Create Obsidian Note…**.
- **Already have a paper note?** [Check your template and file layout](docs/export.md#set-up-export). Keep personal writing inside your two named persist blocks. Automatic export replaces only the section **between** them.

Try an automatic update with your test paper.

1. Open **Settings → Obsidian Live Note**. If the read-only setup check fails, fix the reported issue and click **Recheck**. Once it passes, select the checkbox under **One-way export**.
2. Hover over the document icon in the note toolbar. Check the filename and wait for **Verified** before editing the child note.
3. Add a sentence, wait for Zotero to save, and look for **Exported**. Open **Image classification** in Obsidian and check **Backlinks** for the paper note.

If export is **Paused**, [compare the changes](docs/export.md#automatic-export-and-recovery) and choose **Recheck** from the document icon. Manual commands still work when automatic export is off.

### Show numbered citations in Obsidian

Name each paper note after its citation key, with an `@` prefix. For example, `@digit-classification.md` matches the bibliography key `digit-classification`.

1. Set up [Pandoc Reference List](https://github.com/community-archive/obsidian-pandoc-reference-list) in Obsidian with your bibliography. Under **Citation style**, choose [IEEE](https://github.com/citation-style-language/styles/blob/master/ieee.csl) for bracketed numbers.
2. Enable **Process citations in links** and **Render reading mode inline citations**.
3. In another note, cite your papers with `[[@digit-classification]]` and `[[@image-resizing]]`. Replace the example keys with your own. Switch to **Reading View** to see `[1]` and `[2]` in citation order. The Markdown source keeps both links.

To show the reading notes themselves, [embed the section](https://obsidian.md/help/embeds) with `![[@digit-classification#Reading notes]]`. The embed follows changes to the paper note.

## Limits

- The editor works in child notes in the library and PDF reader. Standalone notes and separate note windows use Zotero’s usual editor.
- Live Note supports selected Obsidian syntax and snippets. It doesn’t run Obsidian plugins inside Zotero. Some rich-text formatting, such as custom colors and table layouts, may be lost on export.
- Vault access requires an absolute POSIX path without symbolic links. See [vault matching options](docs/export.md#vault-options) and [template limits](docs/export.md#template-runtime-and-limits).

[Editing guide](docs/editing.md) · [Export and recovery](docs/export.md) · [Changelog](CHANGELOG.md) · [Development and packaging](DEVELOPING.md)

## License

[MIT](LICENSE). The XPI includes third-party licenses in `THIRD-PARTY-NOTICES.txt`.
