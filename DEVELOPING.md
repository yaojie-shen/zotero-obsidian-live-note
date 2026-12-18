# Development and packaging

Use Node.js 24 or newer with the [Obsidian Live Note source](https://github.com/yaojie-shen/zotero-obsidian-live-note). From a clean checkout run the following commands.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

The automated export tests use synthetic data and an in-memory filesystem. No live vault or Zotero profile is needed. Test two unrelated layouts, missing and partial settings, unsafe paths and configuration changes before accepting an export change.

## Boundaries

- `addon/bootstrap.js` handles lifecycle, chrome registration, the settings pane and a null-principal template sandbox.
- `src/host.ts` registers a single library item menu and serializes disk operations across windows. Navigation, layout, tab restoration and editor ownership stay with Zotero.
- `src/native/index.ts` scopes native views and save notifications. `input.ts` dispatches transactions to the active ProseMirror text or math view. `latex.ts` parses data without evaluating snippet code.
- `reading.ts` uses view-only ProseMirror decorations for literal links and labels Zotero’s own hyperlink popup. `links.ts` resolves unique local targets for display, opening and conversion. Never patch the stored document to change how it looks.
- `catalog.ts` separates cached search from fresh export matching. `export.ts` checks the import boundary, prepares referenced assets, verifies backups and commits the file. Shared template and conversion logic lives under `src/core`.

The [Zotero plugin template](https://github.com/windingwind/zotero-plugin-template/blob/main/src/hooks.ts), [Better Notes](https://github.com/windingwind/zotero-better-notes) and [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect) are useful references for lifecycle, editing workflows and vault configuration.

## Release checks

Build twice and compare SHA-256 hashes. Inspect the archive and confirm that the package versions, plugin ID, compatibility range, download link and hash in `dist/update.json` agree with `dist/zotero-obsidian-live-note.xpi`. The [update feed](https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/latest/download/update.json) and XPI must be assets of the same latest release. The XPI filename must match the final segment of `update_link`. Only those two files are release artifacts. The build installs nothing and publishes nothing.

Run the unmodified XPI in a disposable, offline Zotero profile with a separate home, data directory and vault. Test upgrading over the previous XPI, native library and reader edits, undo, composition, keyboard and pointer completion, save and reopen, export conflict and recovery, settings, narrow and dark layouts, and disable cleanup. Start the upgrade from 1.1.1 with a recognized native popup open. The popup inherited at startup must stay native. Move the selection away and back, then verify one localized card and one status line. Both navigation rails should match the disabled state, with no legacy sidebar or tab after restart. Check the menu labels before restart, creation and refresh cancellation, file collisions, no-op refresh and retention of persist blocks. Intercept outbound launches and verify local wikilinks, ordinary URLs, aliases, unlink, undo and round-trip export. Check backup hashes and compare the byte ranges outside the import area. Keep any privileged test driver separate from both the source package and release archive.

### First-paint regression

Open a native child note containing `<a href="Sample Topic">Demo</a>` and a literal `[[Sample Topic|Demo]]` with one matching Markdown file. Start recording before pointer down. Compare the first visible frame to the settled card, including title, alias, rectangle, focus, scroll position and popup count. Repeat immediately after editor initialization, on a warm click, and in a narrow dark reader. Capture Gecko paint notifications and snapshots alongside animation frames. A settled screenshot alone misses the original bug.

Hold the optional LaTeX settings read while clicking a link. Verify that releasing the read preserves the existing card. Type `mk` during the wait and check that the text stays literal. Test disabled and enabled snippets, a missing file and a superseded read. Switch between links while reusing a popup that briefly shows a URL input. Replace the anchor before and after the 120 ms deadline and verify that the selection keeps its original deadline and outcome.

In a scrolled narrow pane, switch directly from a tall alias card to HTTPS, Zotero and unresolved links. Compare each popup with a click from plain text. Hit-test Edit and Unlink and verify native routing. Repeat with a slow lookup. With MarkDB inheritance active, change vaults during settings reads, expired lookups and queued saves. Verify that neither vault receives a pending write and that old rules and rows are discarded. Repeat with a local override and confirm that the active binding is unchanged.

Exercise a second alias with the same destination, a missing or duplicate name and a slow directory walk. Switch to a web link, press Escape, change selection or disable the add-on during a pending lookup. A late result must never replace the next popup or change a native fallback. The display cache can only come from a complete filename scan. Search tolerates partial results and cannot verify uniqueness. Always recheck local destinations before opening and exporting.

The build includes the project’s [MIT license](LICENSE) in the XPI and collects upstream license texts in `THIRD-PARTY-NOTICES.txt` from the bundled dependency graph. Keep both files in the package. When upgrading Nunjucks or Turndown, recheck the embedded browser code and license comments that esbuild cannot discover as separate packages.
