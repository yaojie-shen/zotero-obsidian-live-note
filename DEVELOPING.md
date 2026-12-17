# Development and packaging

Use Node.js 24 or newer. From a clean checkout run the following commands.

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

Build twice and compare SHA-256 hashes. Inspect the archive and confirm that the package versions, plugin ID, compatibility range, download link and hash in `dist/update.json` agree with `dist/zotero-obsidian-live.xpi`. Only those two files are release artifacts. The build installs nothing and publishes nothing.

Run the unmodified XPI in a disposable, offline Zotero profile with a separate home, data directory and vault. Test upgrading over the previous XPI, native library and reader edits, undo, composition, keyboard and pointer completion, save and reopen, export conflict and recovery, settings, narrow and dark layouts, and disable cleanup. Start the upgrade with the old sidebar visible and a Markdown tab open. Verify pending edits flush, both navigation rails match the disabled state, and no old page returns when undoing tab closure or restarting. Check the menu labels before restart, creation and refresh cancellation, file collisions, no-op refresh and retention of persist blocks. Intercept outbound launches and verify local wikilinks, ordinary URLs, aliases, unlink, undo and round-trip export. Check backup hashes and compare the byte ranges outside the import area. Keep any privileged test driver separate from both the source package and release archive.

The build collects upstream license texts in `THIRD-PARTY-NOTICES.txt` from the bundled dependency graph. Those notices cover dependencies only. Confirm the project’s distribution terms with the maintainer before publication.
