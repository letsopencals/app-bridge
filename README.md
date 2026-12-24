# Opencals app bridge

The packages for building an app that runs inside the [Opencals](https://opencals.com) dashboard.

| Package | What it is |
|---|---|
| [`@opencals/app-bridge-next`](packages/app-bridge-next/README.md) | The Next.js setup: one config, sessions, Admin API access, webhooks. **Start here.** |
| [`@opencals/app-bridge`](packages/app-bridge/README.md) | What it is built on, for any framework: session tokens, dashboard messages, React hooks |

Both are ESM only and run on Node 20 or later. They are released together with the same version. While that version is
0.x, a minor release may change an API and a patch release may not.

## Working on the packages

Building needs Node 22.18 or later (the build tool's requirement, not the packages').

```bash
scripts/install.sh
npm run typecheck
npm test
```

Both `typecheck` and `test` build first. After changing `packages/app-bridge/src/script/runtime`, run
`npm run build:runtime` and commit the generated file; the build fails while it is out of date.

| Command | What it does |
|---|---|
| `scripts/pack-into.sh <consumer>` | Builds both packages and installs them into another checkout, to try unreleased work |
| `npm run check:tarballs` | Packs a fresh clone, checks the tarballs, and builds and opens a new Next.js app from each README |
| `npm run scan:release` | Looks for secrets and private references in the files, the history and the tarballs (needs `gitleaks`) |
| `npm run scan:before-release` | The same scan, but it fails without a list of extra terms (see Releasing) |

The version of `@opencals/admin-sdk` comes from npm. To use an unpublished build, set `ADMIN_SDK_TARBALL` to a file
made by `npm pack`; `install.sh`, `pack-into.sh` and `check:tarballs` read it.

In the READMEs of the packages, a code block with a `title` is a file of the example app, and `check:tarballs` runs it.

## Releasing

1. Every change that users notice comes with a changeset: `npm run changeset`.
2. `npm run version-packages` turns the changesets into one new version for both packages and updates the changelogs.
   Merge that as a pull request.
3. Run `npm run scan:before-release` by hand. `RELEASE_DENYLIST_FILE` names a file kept outside the repository with extra
   terms to refuse, one per line; the script fails when it isn't set or holds no terms. Keep those terms out of CI,
   where the log would show which lines match.
4. Run the **Release** workflow on `main`. It checks and packs the packages, then stages them on npm.
5. A maintainer approves them on npm with two-factor authentication: `@opencals/app-bridge` first, because
   `@opencals/app-bridge-next` needs it.

## License

[MIT](LICENSE)
