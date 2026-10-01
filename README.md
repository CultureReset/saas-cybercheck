# App Store for Paperclip

A Paperclip plugin that gives every workspace an **App Store**: browse the apps
you publish, add the ones you want, and keep your own entries inside each one.

```
Your Paperclip fork (CultureReset/paperclip)   ← the platform: login, workspaces
   └─ this plugin (CultureReset/saas-cybercheck) ← the store, inside every workspace
        └─ reads CultureReset/Universal-dashboard-/catalog.json ← what's published
```

Built from **Modular** (`CultureReset/App-build-`): an app is a manifest that
describes its fields, lists, settings and permissions. It is never code. One
shared runtime draws every app, so apps sit side by side without any way to
break each other. `src/modular/` holds Modular's spec, validation and
formatting, copied unchanged.

## What a workspace sees

- **App Store** in the sidebar.
- **Store tab:** every app in the catalog. **Add** shows what the app will be
  allowed to do, then adds it to this workspace only.
- **My apps tab:** the apps this workspace has. Open one to manage its entries
  (menu items, FAQs, listings, …) and its settings, update it, or remove it.
- **Update available** when the catalog has a newer version. If the update asks
  for something new, the owner must accept it first.

Each workspace's apps and entries are stored in Paperclip's own database, in
this plugin's tables (`migrations/001_store.sql`: `installs`, one row per app a
workspace has added, holding a copy of the manifest it accepted; `records`, the
entries inside each app), and are scoped to that
workspace by the Paperclip host. Another workspace can't see or touch them.

## Publish, update, remove apps

All of that is done by editing the catalog. See the
[catalog README](https://github.com/CultureReset/Universal-dashboard-#readme).
The store re-reads the catalog every minute. Point it at a different catalog
under **Settings → Plugins → App Store → Catalog URL**.

## Install into Paperclip

`dist/` is committed, so a checkout is ready to install with no build step:

```bash
git clone https://github.com/CultureReset/saas-cybercheck /opt/paperclip-plugins/app-store
pnpm paperclipai plugin install /opt/paperclip-plugins/app-store
```

To update: `git pull` in that folder, then reinstall the plugin, or restart
Paperclip.

## Develop

```bash
pnpm install
pnpm build          # dist/: worker, manifest, ui, check-catalog
pnpm test           # unit tests; no network or database needed
STORE_TEST_DATABASE_URL=postgres://… pnpm test   # also runs the Postgres test
pnpm typecheck
```

Rebuild and commit `dist/` with every change. CI fails if it is stale.

`.paperclip-sdk/` holds the plugin SDK packed from the Paperclip fork, so the
plugin builds against the same host version it runs in. Refresh it with
`paperclipai plugin init` from the fork when the fork updates.

## What's not here yet

- **Public pages.** Modular apps can show a public page (`/u/<handle>`). The
  manifests keep that information, but this plugin only gives workspace members
  the owner screens for now.
- **Charging for apps.** `pricing` is shown on each app but nothing is billed.
