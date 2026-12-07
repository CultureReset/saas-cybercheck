# saas-cybercheck

**What it is:** a plugin for Paperclip (the CultureReset fork), published as `@culturereset/paperclip-store` / plugin id `culturereset.paperclip-store`, called "App Store". **What it does:** it adds an App Store page and sidebar link to every Paperclip workspace. A workspace can browse apps listed in a JSON catalog, add them (after accepting the permissions each declares), keep its own entries inside each app, update apps when the catalog has a newer version, and remove them. **Status:** working and small. It is a complete plugin with tests and CI, and `dist/` is committed so it can be installed without a build. I did not run `pnpm install` or the tests here. The repo name suggests a CyberCheck SaaS, but the code is not that: it is the App Store plugin.

## Where it fits

Three repos are chained, per the old README: the Paperclip fork (`CultureReset/paperclip`, login and workspaces) hosts this plugin, and the plugin reads `CultureReset/Universal-dashboard-/catalog.json` for the published apps. The apps are "Modular" manifests (`CultureReset/App-build-`): a manifest describes fields, lists, settings and permissions and is never code. `src/modular/` is copied unchanged from that repo. In A NEXT GENT terms this is an owner-surface piece (the app store inside Paperclip, the work authority on :3100), related to the VAPPS Store idea. It does no approvals, SMS or phone work.

## How it works

1. `src/manifest.ts` declares the plugin: capabilities (`http.outbound`, database namespace migrate/read/write, UI page and sidebar slots, instance settings), the database namespace `app_store`, a `catalogUrl` setting, and two UI slots: a page `StorePage` at route `store` and a sidebar link `StoreSidebarLink`.
2. `src/worker.ts` (`definePlugin`) fetches the catalog through `ctx.http.fetch`, caches it for 60 s (`CATALOG_TTL_MS`) and serves the last good copy if a refresh fails. `parseCatalog` in `src/catalog.ts` validates every entry against the Modular manifest spec, skips broken or duplicate entries and reports them as problems.
3. Reads registered with `ctx.data.register`: `store` (catalog apps plus what this workspace has installed, update-available flags, new-permission lists, and installed apps no longer in the catalog) and `app` (one install's manifest, settings, records grouped by collection, and a pending update).
4. Actions registered with `ctx.actions.register`: `install` (the caller must pass back every permission the app declares), `uninstall`, `update` (needs the owner to accept any new permissions), `rename`, `save-settings`, `create-record`, `update-record`, `delete-record`, `refresh-catalog`. The workspace id comes from the host's authorised context (`companyOf`), not from UI parameters, for actions. Field values are validated by `src/modular/values.ts` (`validateFields`, `validateOwnerRecord`).
5. Data lives in the plugin's own Postgres schema `plugin_app_store_a3cb3f71cc` (`migrations/001_store.sql`): `installs` (one row per workspace and app, holding a copy of the accepted manifest, config and granted permissions; unique on company and app) and `records` (entries per install and collection, with position). Both cascade-delete with the company.
6. `src/ui/index.tsx` is the React UI (store tab, My apps tab, consent dialog, forms built from field descriptors) using `@paperclipai/plugin-sdk/ui`.
7. `src/check-catalog.ts` is a CLI: `node dist/check-catalog.js catalog.json` validates a catalog before publishing and exits non-zero on any bad entry (meant for the catalog repo's own CI).

## What's inside

| Path | Contents |
|---|---|
| `src/manifest.ts`, `src/constants.ts` | Plugin manifest; ids, schema name, default catalog URL, 60 s TTL, data and action keys |
| `src/worker.ts` | Plugin worker: catalog loading, data reads and the nine actions (348 lines) |
| `src/catalog.ts`, `src/check-catalog.ts` | Catalog parsing, version compare, permission diff; the validation CLI |
| `src/modular/` | `spec.ts` (zod manifest schema: field types, collections, settings, permissions, pricing, public templates), `values.ts` (field coercion and validation), `format.ts` |
| `src/ui/index.tsx` | Store page and sidebar components (537 lines) |
| `migrations/001_store.sql` | `installs` and `records` tables and an index |
| `tests/plugin.spec.ts`, `tests/fixtures/catalog.json` | Vitest tests with the Paperclip SDK test harness; fixture catalog of two apps (`faq`, `qr-menu`). A Postgres test runs only when `STORE_TEST_DATABASE_URL` is set |
| `dist/` | Committed build output (worker, manifest, UI, check-catalog, source maps) |
| `.paperclip-sdk/` | Two packed tarballs of the plugin SDK (1.0.0) and shared package (0.3.1) from the Paperclip fork, used as file dependencies |
| `esbuild.config.mjs`, `rollup.config.mjs`, `tsconfig.json`, `vitest.config.ts`, `package.json`, `pnpm-lock.yaml` | Build and test config |
| `.github/workflows/ci.yml` | CI: Postgres 16 service, pnpm 10, Node 24, typecheck, tests, and a check that `dist/` is not stale |

## Run / deploy

- Install into Paperclip (from the old README): `git clone https://github.com/CultureReset/saas-cybercheck /opt/paperclip-plugins/app-store` then `pnpm paperclipai plugin install /opt/paperclip-plugins/app-store`. Update by `git pull` and reinstall or restart Paperclip.
- Develop: `pnpm install`, `pnpm build` (esbuild into `dist/`), `pnpm test`, `pnpm typecheck`, `pnpm dev`, `pnpm dev:ui` (port 4177). Rebuild and commit `dist/` with every change.
- Config: plugin setting `catalogUrl` (Settings, Plugins, App Store, Catalog URL); default is the raw `catalog.json` of `CultureReset/Universal-dashboard-` on `main`. Env var name for tests: `STORE_TEST_DATABASE_URL`.

## Last month

No commits since 2026-11-07. The repo has a single commit, 2026-10-01, "App Store plugin for Paperclip, built from Modular" (authored by Claude), on `main`, its only branch.

## Gaps and risks

- Public pages (`/u/<handle>`) are not implemented; manifests keep the data but only workspace members get owner screens.
- Charging for apps is not implemented: `pricing` is displayed but nothing is billed.
- Depends on three other repos that are not here (Paperclip fork, `Universal-dashboard-` catalog, `App-build-`), and `src/modular/` must be kept in step with Modular by hand.
- The schema name `plugin_app_store_a3cb3f71cc` is hard-coded in the SQL and must change if the plugin id changes.
- The default catalog is fetched from a public GitHub raw URL; whoever can push to that repo controls what workspaces can add.
- Large committed artifacts (`dist/worker.js` about 1.7 MB, source maps, SDK tarballs).
- No committed secrets seen.
