# Grove C0b storage fixture

A synthetic page that checks whether a browser keeps saved entries and a working signing key while
its app stays closed. It holds invented text only and makes no chain, indexer or Agent calls: its
content security policy allows requests to its own origin and nothing else.

**Alpha builds only.** Both Vite configs add `vite-plugin.ts` when the build's flavor is `alpha`
(the `alpha` branch, or an explicit `PWA_MANIFEST_FLAVOR=alpha`). Beta, production and development
never get the files. The page also refuses to run anywhere but the two addresses below and the
extension with the fixed ID.

## What the operator records

| Item | Value |
|---|---|
| Source revision | `6ad67c674a86f258f5ddb88f7b2dfb966d946cf3` |
| Extension version | `1.0.0` |
| Package SHA-256 | `c25a545412c71a7a08e902b99ac77445212e477287e19ef4242787b59be2d5db` |
| Extension ID | `bmbfkmhpkibfadjfefdooodiogedkbnk` |

Build the package from the repository root. The command prints its SHA-256, which must match the
table:

```bash
python3 packages/shared/fixtures/grove-c0b/package.py /path/to/new.zip
```

Unzip it, load the folder as an unpacked extension in a disposable browser profile, check the ID,
then open the extension's options page.

## Where the page opens

| Entry point | Address | Name the page shows |
|---|---|---|
| Installed App | The **Open C0b storage fixture** link on Home or the sign-in screen | `installed-app` |
| Browser tab, App | `https://alpha.greengoods.app/home/grove-c0b-v1/index.html?gg_reload=1` | `app-tab` |
| Browser tab, Hub | `https://alpha.hub.greengoods.app/grove-c0b-v1/index.html` | `hub` |

- Use the full address. The page stays disabled at the folder address without `index.html`.
- On the App's address, keep `?gg_reload=1` until **Prepare offline page** has run. Without it, the
  App's service worker answers with the App itself.
- The link shows only in the installed App. Use it from Home or the sign-in screen, with any sheet
  or dialog closed: the link hides while one is open, and some review screens hide it too. The App's
  service worker saves the link with the App's first page, so it opens offline once
  **Prepare offline page** has run.
- An App installed before the fixture shipped shows the link only after it takes the App update.
- Check the name on the page before seeding. The page reads `installed-app` only in a standalone
  window, so a desktop install whose title bar is hidden reads `app-tab`.
- The label "Dec 7 setup only" marks the setup buttons. Its date is part of the packaged bytes.

## Changing or removing it

The six packaged files are byte-for-byte copies from the source revision, and
`packages/client/src/__tests__/vite/grove-c0b-fixture.test.ts` pins their digests. Changing one gives
a new package digest, so a storage test already running can no longer be compared with it.

To remove the fixture, delete this folder, that test, the Hub cases in
`packages/admin/src/__tests__/vite/production.test.ts`, the plugin lines in the two `vite.config.ts`
files and the entry in `knip.ts`. A browser that ran **Prepare offline page** keeps its own offline
copy and its saved entries until someone clears that site's data.
