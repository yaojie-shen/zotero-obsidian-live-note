# Releasing Obsidian Live Note

Pushing a new stable tag such as `v1.2.3` to the **public** repository
`yaojie-shen/zotero-obsidian-live-note` starts an automatic release. Branch pushes,
archival tags and prereleases do not publish. There is no manual publishing trigger.

## Prepare the public source

- Release only reviewed commits on the public default branch. Keep private history
  and local archival tags out of the public repository. To adopt this workflow in
  an independent public source tree, copy and review `.github/workflows/release.yml`,
  `scripts/verify-release.mjs` and this guide together before tagging.
- Restrict creation of release tags to trusted maintainers and protect them against
  changes and deletion. The tagged revision supplies the workflow itself.
- Choose a version higher than every existing stable release. Use the same
  `MAJOR.MINOR.PATCH` without leading zeroes in `addon/manifest.json`, `package.json`
  and both root version fields of `package-lock.json`.
- Set the manifest homepage to `https://github.com/yaojie-shen/zotero-obsidian-live-note`
  and the Zotero update URL to
  `https://github.com/yaojie-shen/zotero-obsidian-live-note/releases/latest/download/update.json`.
  Keep the package name `zotero-obsidian-live-note` in the build and lockfile.
  Both the download link and release must use `zotero-obsidian-live-note.xpi`.

## Rehearse locally

Use a clean, disposable source directory with no existing `dist`, Bash and Node.js
24 or newer. Set `tag` to the planned tag. These commands do not create a Git tag
or contact the release API.

```bash
set -euo pipefail
tag=v1.2.3
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run build
node scripts/verify-release.mjs "$tag"
mv dist dist.first
npm run build
node scripts/verify-release.mjs "$tag"
xpi="$(node -p 'require("./package.json").name').xpi"
cmp "dist.first/$xpi" "dist/$xpi"
cmp dist.first/update.json dist/update.json
```

Run the manual release checks in [DEVELOPING.md](../DEVELOPING.md) before
approving the tag. Push only that single approved tag. Wait for the workflow
to finish before starting another release.

## Verify or recover

The read-only build checks both builds, including the packaged files and the
SHA-256 in `update.json`. The publishing job receives just the XPI and
`update.json`. It checks the remote tag, default branch history and release order.
GitHub CLI stages both assets in a draft before publishing the release as latest.

After publication, check that the manifest update URL returns the expected version
and that the XPI at its `update_link` matches `update_hash`. If the run fails,
inspect the logs and any draft before retrying. A matching draft or release blocks
a retry. Never move a tag or replace assets on a published version. Use a new
patch version for a correction.
