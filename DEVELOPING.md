# Development and packaging

Use Node.js 24 or newer. From a clean checkout run the following commands.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Use only isolated synthetic fixtures for integration and browser tests. Set `VAULT` and `TEST_NOTES` explicitly for optional fixtures.

## Boundaries

- `addon/bootstrap.js` handles lifecycle, chrome registration, the settings pane and a null-principal template sandbox.
- `src/host.ts` owns the purple sidebar, tabs and shared file queue. `src/editor` contains its isolated CodeMirror UI.
- `src/native/index.ts` scopes native views and save notifications. `input.ts` dispatches transactions to the active ProseMirror text or math view. `latex.ts` parses data without evaluating snippet code.
- `catalog.ts` separates cached search from fresh export matching. `export.ts` checks the import boundary, prepares referenced assets, verifies backups and commits the file. Shared template and conversion logic lives under `src/core`.

The [Zotero plugin template](https://github.com/windingwind/zotero-plugin-template/blob/main/src/hooks.ts), [Better Notes](https://github.com/windingwind/zotero-better-notes) and [MarkDB-Connect](https://github.com/daeh/zotero-markdb-connect) are useful references for lifecycle, editing workflows and vault configuration.

## Release checks

Build twice and compare SHA-256 hashes. Inspect the archive and confirm that the package versions, plugin ID, compatibility range, download link and hash in `dist/update.json` agree with `dist/zotero-obsidian-live.xpi`. Only those two files are release artifacts. The build installs nothing and publishes nothing.

Run the unmodified XPI in a disposable, offline Zotero profile with a separate home, data directory and vault. Test upgrading over the previous XPI, native library and reader edits, undo, composition, keyboard and pointer completion, save and reopen, export conflict and recovery, settings, narrow and dark layouts, the purple page and disable cleanup. Check backup hashes and compare the byte ranges outside the import area. Keep any privileged test driver separate from both the source package and release archive.

The build collects upstream license texts in `THIRD-PARTY-NOTICES.txt` from the bundled dependency graph. The KaTeX license is also included alongside the renderer. [KaTeX fonts](https://github.com/KaTeX/katex-fonts/blob/master/LICENSE) are MIT licensed, copyright 2018 Khan Academy. Those notices cover dependencies only. Confirm the project’s distribution terms with the maintainer before publication.
