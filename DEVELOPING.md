# Development and packaging

Use Node.js 24 or newer. Run these commands from a clean checkout.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
```

The release workflow installs locked dependencies with lifecycle scripts disabled. Review the install requirements for `esbuild` and `fsevents` before upgrading build tooling.

The integration suite uses in-memory vaults and synthetic templates, so it runs with no local vault or Zotero profile. Test two unrelated vault layouts and confirm that incomplete export settings never create directories, notes, backups, or images. Keep personal notes and logs out of commits.

## Boundaries and runtime mechanics

- `addon/bootstrap.js` handles add-on lifecycle, chrome registration, the settings pane, and a null-principal template sandbox.
- `src/host.ts` registers a single library item menu and serializes disk operations across windows. Navigation, layout, tab restoration, and editor ownership remain with Zotero.
- `src/native/index.ts` scopes native views and save notifications. `input.ts` dispatches transactions to the active ProseMirror text or math view. `latex.ts` parses snippet data without evaluating snippet code.
- `slash.ts` tracks a typed query and positions its menu. `slash-commands.ts` checks Zotero's schema and dispatches a single native transaction. `status.ts` attaches the export indicator to the native toolbar and receives read-only status, copy, and recheck callbacks.
- `presentation.ts` adds view-only callout and task decorations. `core/markers.ts` shares leading marker recognition with Markdown export.
- `reading.ts` uses view-only ProseMirror decorations for literal links and labels Zotero's own hyperlink popup. `links.ts` resolves unique local targets for display, opening, and conversion. Never patch the stored document to change how it looks.
- `catalog.ts` separates cached search from fresh export matching. Search metadata and the link-card filename list cache for 20 seconds and refresh asynchronously. When the filename list is unavailable, only a likely local link waits up to 120 ms for a lookup, while web and Zotero links skip it.
- `export.ts` checks the import boundary, prepares referenced assets, verifies backups, and commits files. Native child-note saves schedule a check after 2500 ms, coalesce repeated saves for the same parent, and cancel pending work on shutdown. On a matching first read, the verified content hash stays in memory, and successful automatic replacements persist the hash and child keys in the Zotero profile. The writer stages Markdown in a neighboring temporary file (or overwrites existing files in place inside macOS iCloud Drive to preserve file identity and avoid sync conflicts). Before replacing an existing note, it rechecks the original bytes, though another process can still alter the file between that check and rename. Shared template and conversion code lives under `src/core`.

The [Zotero plugin template](https://github.com/windingwind/zotero-plugin-template/blob/main/src/hooks.ts), [Better Notes](https://github.com/windingwind/zotero-better-notes), and [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect) are useful references for add-on lifecycle, editing workflows, and vault configuration.

## Release checks

Build twice and compare SHA-256 hashes to verify reproducibility. Inspect the archive and confirm that package versions, plugin ID, compatibility range, download link, and hash in `dist/update.json` match `dist/zotero-obsidian-live-note.xpi`. Only those two files are release artifacts. The build installs nothing and publishes nothing. See the [release guide](docs/releasing.md) for the local verification commands and automated GitHub release process.

Run the unmodified XPI in a disposable, offline Zotero profile with a separate home, data directory, and vault.

- Test upgrading over the previous XPI, native edits in the library and PDF reader, undo, IME composition, keyboard and pointer completion, save and reopen, export conflict and recovery, settings, narrow and dark layouts, and disable cleanup.
- Verify fresh, unset, legacy true and explicit off installs with a configured vault. Expect no automatic export or document icon until an explicit opt-in. In Settings, test both locales, external repairs and **Recheck**, cancellation during validation, and restart with an unchanged approved setup. Change the vault, matching rules, first format and template during a queued save and during staging. Confirm no replacement, no replay and no automatic opt-in after repair.
- Include an upgrade from 1.2.1 with a recognized native popup open. The popup inherited at startup must stay native. Move the selection away and back, then confirm one localized card appears. After opting in to export, confirm one toolbar status button appears.
- Confirm both navigation rails match the disabled state, with no legacy sidebar or standalone tab after restart.
- Check menu labels before restart, creation and refresh cancellation, file collisions, no-op refresh, and retention of persist blocks.
- Intercept outbound launches to verify local wikilinks, ordinary URLs, aliases, unlink, undo, and round-trip export. Check backup hashes and compare byte ranges outside the import area.
- Keep any privileged test driver separate from both the source package and the release archive.

### Native Notes controls

- At 490 and 320 CSS px, compare toolbar button rectangles and editor height with export on and off. Confirm the document icon appears once, native search and arrow keys still work, and the editor adds no extra bottom row. Exercise hover, focus, keyboard dismissal, a long error message, copying proposed text, and read-only recheck. Switch notes and disable the add-on while details are open.
- At 320 px, add and remove the native Return button and replace its slot without resizing. Confirm the export icon appears once, geometry returns to its original bounds, and arrow and Tab navigation follow the visible order.
- In two library windows, change the inherited vault and toggle export off and on, including with the second window idle and with a different parent selected. Opt in again for the new vault. Each open note must display its own verified filename.
- Run the same dollar-escaping sequences with the add-on disabled and with **Markdown shortcuts** both on and off. Seed `$2 + x $ “Cost ` and append `$25`, then seed `Cost $25 [[Evidence|Value \$5]] ` and append `$a`. Both must stay literal through every keystroke and Enter. Repeat with Space or Enter right after the new dollar. Expect native timing except where the host would consume an escaped endpoint. Check odd and even backslash counts, undo, IME, paste, existing text, and multiple formulas. Compare the native model, saved HTML, exported Markdown, and reopened note. Verify `$$` followed by Space in a fresh paragraph and a literal `\$25` before `$x+y$`.
- Try both `/` and `[[` after `$2 + x `, `$2 + x$ `, `Cost $25 `, and `Cost \$25 `. Only the second and fourth should allow completion. Check a hard line break after an unmatched backtick, native code and links, aliases, two consecutive wiki completions, ordinary Enter, headings, emphasis, math snippets, and fractions.
- Capture the first visible frame after typing `/`. Verify that composing and committing Chinese text leaves it literal. Start a fresh English slash query and apply a heading in the middle of formatted text. Check the model, cursor, undo, redo, save, reopen, and exported bytes. Test both math modes, lists, code, and link completion. Repeat after cancelling, pasting, scrolling away, and toggling the slash setting. Confirm that disabling other modules leaves the slash menu usable without their actions.

### Native callout authoring

Keep the native quote, marker, and title in a single ProseMirror document. `callout.ts` owns range checks and transactions. Bind `callout-input.ts` after completion so an active menu receives Enter first. `callout-menu.ts` adds the Format Text option and title picker. Render icons and empty labels with view decorations, and never serialize UI elements into the note.

- At 320 and 490 CSS px, in library and PDF reader notes, type `/` after an existing callout. Verify Quote, Callout, the type submenu, Chinese composition, aliases, cancellation, and independent preferences.
- Click an empty title, check for the blinking caret, type and split a rich title, move into the body, and exit on an empty final paragraph. Test Backspace at every boundary and typing right outside. Repeat inside a parent callout.
- Convert existing rich paragraphs and a plain quote, switch types, toggle a nested fold, change folding defaults, and unwrap. Compare the exact model and selection before and after undo and redo.
- Verify keyboard focus, paste, search, scrolling, disabling while a picker is open, native save, reopen, and protected Markdown. Opening a picker or toggling a chevron alone must leave the document and exported file unchanged.

### Native presentation

- At 320 and 490 px, compare light and dark native bullet lists and blockquotes with both display preferences on and off. Test all [22 checkbox markers](docs/editing.md#alternate-checkboxes), covering upper and lower case, wrapped lines, and nested ordinary items. Click an icon and replace one character, then check undo, redo, save, and restart.
- Check typed and existing [callouts](https://help.obsidian.md/callouts), title-only and nested quotes, hard breaks, inline math, code, links, and numbered body lists. Activate the chevron with the mouse, Space, and Enter. Confirm focus changes and folding alone never edit or export the note. Edit a folded callout's title after expanding it and confirm undo keeps the open view. Inspect stored HTML, database content, and exported Markdown for marker case, nested indentation, protected blocks, and the absence of decoration classes and controls.
- Type every task state, including the straight quote, with **Markdown shortcuts** both on and off. Complete `[*] Read *now` with another star and verify the state, emphasis, and single-step undo. Bold an entire marker and title, search for `info` inside a title-only callout, and check a nested task under a numbered row. Start a folded quote and enter its body using both Enter and Shift+Enter. Navigate hidden text via arrows and search, collapse over a selection, and disable the add-on while a chevron holds focus. Verify native copy serialization, citation actions, and highlight actions inside a callout. Select only `A` in `\$x$Arest` and type a period, repeating with formatted text. Compare Enter inside a heading and a list item ending with the same escaped pair.

### Empty task caret

- In narrow library and PDF notes, use native key input to type `- [l]`, pausing at the closing bracket and again after Space for at least one full caret blink cycle.
- Compare Gecko's caret rectangle and captures with native caret drawing enabled and disabled. The caret should blink at full text height at the body edge beside the red icon. Record focus, DOM range, ProseMirror selection, and paragraph position.
- Repeat across all task states, nested items, an ordinary bullet, light and dark themes, and with task rendering toggled. Test immediate English and IME input, two wiki completions, Escape, arrows, Backspace, Enter, undo, redo, save, and restart. Confirm no extra characters appear in stored text or exported Markdown.

### Native input boundaries

- Compare continuous and resumed `$x_i+y_j$` and `$a_{i}+b_{j}$` against Zotero alone through Space and undo, then check emphasis after a closed expression.
- In the first paragraph of a bullet or quote, finish a Markdown link after a marker, rich text, and a math atom. Only the trailing label should become a link.
- Test selection replacement, Space, Enter, and arrows after escaped inline-code dollars, comparing unescaped cases against host behavior. Repeat with Markdown shortcuts off and test task and callout settings individually.
- Measure the native caret after clearing a title and at the end of title or body text containing only `$f$` or `$h_{seg}$`. Verify composition, focus, arrow navigation, undo, export, and restart.

### First-paint regression

Open a native child note containing `<a href="Baseline Methods">baselines</a>` and a literal `[[Baseline Methods|baselines]]` with one matching Markdown file in the vault.

- Start recording before pointer down, then compare the first visible frame to the settled card across title, alias, bounding rectangle, focus, scroll position, and popup count. Repeat right after editor initialization, on a warm click, and inside a narrow dark reader. Capture Gecko paint notifications and snapshots alongside animation frames because a settled screenshot alone misses the original bug.
- Hold the optional LaTeX settings read while clicking a link, then confirm releasing that read preserves the existing card. Type `mk` during the wait and verify the text stays literal. Test disabled and enabled snippets, a missing file, and a superseded read.
- Switch between links while reusing a popup that briefly shows a URL input. Replace the anchor before and after the 120 ms deadline and confirm the selection keeps its original deadline and outcome.
- In a scrolled narrow pane, switch straight from a tall alias card to HTTPS, Zotero, and unresolved links. Compare each popup against a fresh click from plain text. Hit-test Edit and Unlink to confirm native routing, then repeat with a slow lookup. Scroll a selected missing link completely out of view before the timeout, scroll back, confirm both native buttons return with the link, and compare their position with a fresh click.
- With MarkDB inheritance active, switch vaults during settings reads, expired lookups, and queued saves. Confirm neither vault receives a pending write and old rules and rows are discarded. Repeat with a local directory override and confirm the active binding stays unchanged.
- Test a second alias pointing to the same file, a missing or duplicate name, and a slow directory walk. Switch to a web link, press Escape, change selection, or disable the add-on during a pending lookup. A late result must never replace the next popup or change a native fallback.
- Populate the display cache only from a complete filename scan. Search tolerates partial results and cannot prove uniqueness. Always recheck local destinations before opening and exporting.

## Dependency notices

The XPI includes the project’s [MIT license](LICENSE) and `THIRD-PARTY-NOTICES.txt`. The build collects license texts for bundled packages, including `a-sync-waterfall` and `asap` inside Nunjucks, and preserves embedded notices for `events` in Nunjucks and `collapse-whitespace` in Turndown.
