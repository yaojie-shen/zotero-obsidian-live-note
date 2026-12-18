# Development and packaging

Use Node.js 24 or newer with the [Obsidian Live Note source](https://github.com/yaojie-shen/zotero-obsidian-live-note). Run these commands from a clean checkout.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

The automated export suite uses synthetic data and an in-memory filesystem, so no live vault or Zotero profile is needed. Before accepting an export change, verify two unrelated vault layouts, missing and partial settings, unsafe paths, and configuration changes.

## Boundaries and runtime mechanics

- `addon/bootstrap.js` handles add-on lifecycle, chrome registration, the settings pane, and a null-principal template sandbox.
- `src/host.ts` registers a single library item menu and serializes disk operations across windows. Navigation, layout, tab restoration, and editor ownership stay with Zotero.
- `src/native/index.ts` scopes native views and save notifications. `input.ts` dispatches transactions to the active ProseMirror text or math view. `latex.ts` parses snippet data without evaluating snippet code.
- `slash.ts` tracks a typed query and positions its menu. `slash-commands.ts` checks Zotero’s schema and dispatches a single native transaction. `status.ts` attaches the export indicator to the native toolbar. It receives read-only status, copy and recheck callbacks.
- `presentation.ts` adds view-only callout and task decorations. `core/markers.ts` shares leading marker recognition with Markdown export.
- `reading.ts` applies view-only ProseMirror decorations for literal links and labels Zotero's own hyperlink popup. `links.ts` resolves unique local targets for display, opening, and conversion. Never patch the stored document to change how it looks.
- `catalog.ts` separates cached search from fresh export matching. Search metadata and the link-card filename list cache for 20 seconds and refresh asynchronously. When the filename list is unavailable, only a likely local link waits up to 120 ms for a lookup, while web and Zotero links skip it.
- `export.ts` handles one-way export. Native child-note saves schedule a check after 850 ms, coalesce repeated saves for the same parent, and cancel pending work on shutdown. Shared template and conversion code lives under `src/core`.

### Verify an export change

1. Match against a fresh vault scan. Try a real note next to a fenced example, a YAML list of citation keys, and a duplicate added during confirmation. Put personal and group links in nested callouts, with quoted and list-indented fences nearby. Include empty list items and indented code after a thematic break. The matcher uses markdown-it in CommonMark mode to inspect link tokens without rendering HTML. Check the actual destination and untouched files on the first save and again with a fresh disk adapter. Test conflicting HTML anchors in paragraphs, callouts, and HTML blocks. parse5 reads destinations as inert data. When upgrading markdown-it, recheck the original label and destination offsets, formatted MarkDB expressions, reference links, and URL normalization. Check custom filename filters with both qualified links and fallback matches. Verify that titled and angle-bracketed destinations, repeated definitions, and escaped URLs still flag conflicts. Include a definition used only in protected text and one with no uses. Try a pattern that captures the key in the label and repeats it in the destination. Compare an unrelated alias and test HTML links with both literal and escaped query parameters. Wrap a percent-encoded query after an HTML entity. For personal web items, stub the current account explicitly and test missing and changed accounts, group collisions, and long decimal IDs.
2. Filter by tags before reading each child body. The renderer first tracks reads using placeholder text, then prepares selected bodies and images. A separate render marks the executed persist boundaries, child bodies, and annotation paths. Removing the markers must reproduce the ordinary output. Check the Markdown, copied files, and recorded child keys together, including a separate annotation loop and a child attachment.
3. Verify the area between exactly two executed persist blocks. Change the template while keeping the names, then test a fresh comparison and recovery after restart. A matching read keeps verification in memory. Check the Zotero profile after export for hashes of the area and rendering settings, along with the participating child keys. Try a blank child alongside a saved note, then swap the tags on two notes with identical text.
4. Recreate a deleted note at the same path under a different child with identical text. Fail the profile write before and after the Markdown move. Verify that the pending record blocks the former owner, that a failed move can restore the original comparison, and that recovery checks the intended file and each child's contribution. Repeat with a fresh adapter and only the persisted files. A read-only check cannot carry a new comparison across a restart.
5. During confirmation, try truncating a reused image and replacing it with different bytes of the same size. The writer rechecks matches, settings, and files before staging and again before moving the neighboring temporary Markdown file. Change a child's tags or text during staging and repeat with a fresh item object. Verify that both cases stop replacement. For an existing note, compare the original bytes with the verified backup. Check protected content after YAML validation. Another process can still change files between checks and writes.

The [Zotero plugin template](https://github.com/windingwind/zotero-plugin-template/blob/main/src/hooks.ts), [Better Notes](https://github.com/windingwind/zotero-better-notes), and [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect) are useful references for add-on lifecycle, editing workflows, and vault configuration.

## Release checks

Build twice and compare SHA-256 hashes to verify reproducibility. Inspect the archive and confirm that package versions, plugin ID, compatibility range, download link, and hash in `dist/update.json` match `dist/zotero-obsidian-live-note.xpi`. The [update feed](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/latest/download/update.json) and XPI must ship as assets of the same latest release, and the XPI filename must match the final path segment of `update_link`. Only those two files are release artifacts. The build installs nothing and publishes nothing.

Run the unmodified XPI inside a disposable, offline Zotero profile with a separate home, data directory, and vault.

- Test upgrading over the previous XPI, native edits in the library and PDF reader, undo, IME composition, keyboard and pointer completion, save and reopen, export conflict and recovery, settings, narrow and dark layouts, and disable cleanup.
- Upgrade from 1.1.2 with a recognized native popup already open. The popup inherited at startup must stay native. Move the selection away and back, then confirm one localized card and one toolbar status button appear.
- Confirm both navigation rails match the disabled state, with no legacy sidebar or standalone tab remaining after restart.
- Check menu labels before restart, creation and refresh cancellation, file collisions, no-op refresh, and byte-for-byte retention of persist blocks.
- Intercept outbound launches to verify local wikilinks, ordinary URLs, aliases, unlink, undo, and round-trip export. Check backup hashes and compare byte ranges outside the import area.
- Keep any privileged test driver outside both the source package and the release archive.

### Native Notes controls

At 490 and 320 CSS pixels, compare toolbar button rectangles and editor height with export on and off. Confirm the document icon appears once, the native search and arrow keys still work, and the editor has no extra bottom row. Check hover, focus, keyboard dismissal, a long error, copying proposed text and read-only recheck. Switch notes and disable the plugin with details open.

At 320 px, add and remove the native Return button and replace its slot without resizing. Check that the export icon appears once, geometry returns to its original bounds and arrow and Tab navigation follow the visible order. In two library windows, switch the inherited vault and toggle export off and on. Repeat with the second window idle and with a different parent selected. Each open note should show its own verified filename.

Run the same sequences without the add-on and with Markdown shortcuts on and off. Seed `$2 + x $ “Cost ` and append `$25`. Seed `Cost $25 [[Evidence|Value \$5]] ` and append `$a`. Both must stay literal through each keystroke and Enter. Repeat with Space or Enter directly after the new dollar. Expect native timing except when the host would consume an escaped endpoint. Check odd and even backslash counts, undo, IME, paste, existing text and multiple formulas. Compare the native model, saved HTML, exported Markdown and reopened note. Check `$$` then Space in a fresh paragraph and a literal `\$25` before `$x+y$`.

Try both `/` and `[[` after `$2 + x `, `$2 + x$ `, `Cost $25 ` and `Cost \$25 `. Only the second and fourth allow completion. Check a hard break after an unmatched backtick, native code and links, aliases, two consecutive wiki completions, ordinary Enter, headings, emphasis, math snippets and fractions.

Capture the first visible frame after typing `/`, check that IME composition hides the menu, then start a new query and apply a heading with `/h2` in the middle of formatted text. Check the model, cursor, undo, redo, save, reopen and exported bytes. Exercise both math modes, lists, code and link completion. Repeat after cancelling, pasting, scrolling away and toggling the slash setting. Check that disabling other modules leaves the menu usable without their actions.

### Native callout authoring

Keep the native quote, marker and title in one ProseMirror document. `callout.ts` owns range checks and transactions. Bind `callout-input.ts` after completion so an active menu sees Enter first. `callout-menu.ts` adds the Format Text option and title picker. Use view decorations for icons and empty labels. Never serialize UI into the note.

At 320 and 490 CSS px, in library and reader notes, type `/` after an existing callout. Check Quote, Callout, the type submenu, Chinese composition, aliases, cancellation and independent preferences. Click an empty title, check the blinking caret, type and split a rich title, move into the body and exit an empty last paragraph. Check Backspace at each boundary and typing immediately outside. Repeat inside a parent callout. Convert existing rich paragraphs and a quote, switch types, toggle a nested fold, change defaults and unwrap. Compare exact model and selection before and after undo and redo. Check keyboard focus, paste, search, scrolling, disabling with an open picker, native save, reopen and protected Markdown. Opening a picker or toggling a chevron alone must leave the document and file unchanged.

### Native presentation

At 320 and 490 px, compare light and dark native bullet lists and blockquotes with both display preferences on and off. Test all [Minimal states](https://minimal.guide/checklists), including upper and lower case, wrapped lines and nested ordinary items. Click an icon and replace one character. Verify undo, redo, save and restart. Check typed and existing [callouts](https://help.obsidian.md/callouts), title-only and nested quotes, a hard break, inline math, code, links and numbered body lists. Activate the chevron with the mouse, Space and Enter. Confirm focus changes and folding alone do not edit or export the note. Edit a folded callout’s title after expanding it and check undo preserves the open view. Inspect the stored HTML, database and Markdown for marker case, nested indentation, protected blocks and absence of decoration classes and controls.

Type each task state, including the straight quote, with Markdown shortcuts on and off. Complete `[*] Read *now` with another star. Check the state, emphasis and one undo. Apply bold to a whole marker and title, search for `info` in a title-only callout, and verify a nested task under a numbered row. Start a folded quote and enter a body with both Enter and Shift+Enter. Navigate to hidden text by arrow and search, collapse over a selection and disable the add-on while a chevron has focus. Verify native copy serialization, citation actions and highlight actions in a callout. In a paragraph select only A in `\$x$Arest` and type a period. Repeat with formatted text. Compare Enter in a heading and a list item ending with the same escaped pair.

### Empty task caret

In a narrow library and PDF note, use native key input to type `- [l]`. Pause at the closing bracket and again after Space for at least one full caret blink cycle. Compare Gecko’s caret rectangle and captures with drawing the native caret enabled and disabled. The caret should blink at full text height at the body edge, beside the red icon. Record focus, DOM range, ProseMirror selection and paragraph position. Repeat for all states, nested items, an ordinary bullet, light and dark themes, and with task rendering toggled. Try immediate English and IME input, two wiki completions, Escape, arrows, Backspace, Enter, undo and redo. Save and restart. Check for extra characters in stored text and exported Markdown.

### Native input boundaries

Compare continuous and resumed `$x_i+y_j$` and `$a_{i}+b_{j}$` with Zotero alone through Space and undo. Check emphasis after a closed expression. In the first paragraph of a bullet or quote, finish a link after a marker, rich text and a math atom. Only the trailing label should become a link. Test selection replacement, Space, Enter and arrows after escaped inline-code dollars and compare unescaped cases to the host. Repeat with Markdown off and test task and callout settings alone. Measure the native caret after clearing a title and at the end of title and body text containing only `$f$` or `$h_{seg}$`. Check composition, focus, arrow navigation, undo, export and restart.

### First-paint regression

Open a native child note containing `<a href="Baseline Methods">baselines</a>` and a literal `[[Baseline Methods|baselines]]` with one matching Markdown file in the vault.

- Start recording before pointer down, then compare the first visible frame to the settled card across title, alias, bounding rectangle, focus, scroll position, and popup count. Repeat right after editor initialization, on a warm click, and inside a narrow dark reader. Capture Gecko paint notifications and snapshots alongside animation frames because a settled screenshot alone misses the original bug.
- Hold the optional LaTeX settings read while clicking a link, then confirm releasing that read preserves the existing card. Type `mk` during the wait and verify the text stays literal. Test disabled and enabled snippets, a missing file, and a superseded read.
- Switch between links while reusing a popup that briefly shows a URL input. Replace the anchor before and after the 120 ms deadline and confirm the selection keeps its original deadline and outcome.
- In a scrolled narrow pane, switch straight from a tall alias card to HTTPS, Zotero, and unresolved links. Compare each popup against a fresh click from plain text. Hit-test Edit and Unlink to confirm native routing, then repeat with a slow lookup. Scroll a selected missing link out of view before timeout. When you scroll back, both buttons should line up with the link.
- With MarkDB inheritance active, switch vaults during settings reads, expired lookups, and queued saves. Confirm neither vault receives a pending write and old rules and rows are discarded. Repeat with a local directory override and confirm the active binding stays unchanged.
- Test a second alias pointing to the same file, a missing or duplicate name, and a slow directory walk. Switch to a web link, press Escape, move the selection, or disable the add-on during a pending lookup. A late result must never replace the next popup or alter a native fallback.
- Populate the display cache only from a complete filename scan. Search tolerates partial results and cannot prove uniqueness. Always recheck local destinations before opening and exporting.

## Bundled licenses

The build places the project's [MIT license](LICENSE) in the XPI and collects upstream license texts in `THIRD-PARTY-NOTICES.txt` from the bundled dependency graph. Keep both files in the package. When upgrading Nunjucks or Turndown, recheck embedded browser code and license comments that esbuild cannot discover as separate packages.
