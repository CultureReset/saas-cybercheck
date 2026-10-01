import { randomUUID } from "node:crypto";
import { definePlugin, runWorker, type PluginContext } from "@paperclipai/plugin-sdk";
import { compareVersions, newPermissions, parseCatalog, type Catalog } from "./catalog.js";
import { ACTION_KEYS, CATALOG_TTL_MS, DATA_KEYS, DB, DEFAULT_CATALOG_URL } from "./constants.js";
import { safeParseManifest, type ModuleManifest } from "./modular/spec.js";
import { validateFields, validateOwnerRecord } from "./modular/values.js";

interface InstallRow {
  id: string;
  company_id: string;
  app_id: string;
  app_version: string;
  name: string;
  manifest: unknown;
  config: Record<string, unknown>;
  granted_permissions: string[];
  created_at: string;
  updated_at: string;
}

interface RecordRow {
  id: string;
  collection: string;
  data: Record<string, unknown>;
  position: number;
  created_at: string;
  updated_at: string;
}

/** Per-field problems go back to the form instead of failing the whole call. */
type FieldResult<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

// ── helpers ───────────────────────────────────────────────────────────────

function str(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required.`);
  return value.trim();
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** The company the host authorised for this call. Never taken from the UI's own params. */
function companyOf(context: { companyId: string | null }): string {
  if (!context.companyId) throw new Error("Open the store from inside a workspace.");
  return context.companyId;
}

function requireCompanyParam(params: Record<string, unknown>): string {
  return str(params.companyId, "A workspace");
}

/** The manifest a workspace accepted, re-checked before use. */
function installedManifest(row: InstallRow): ModuleManifest {
  const parsed = safeParseManifest(row.manifest);
  if (!parsed.success) throw new Error(`The installed copy of "${row.name}" is damaged. Remove it and add it again.`);
  return parsed.data;
}

function summary(manifest: ModuleManifest) {
  return {
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    tagline: manifest.tagline,
    description: manifest.description,
    icon: manifest.icon,
    accent: manifest.accent,
    category: manifest.category,
    pricing: manifest.pricing,
    permissions: manifest.permissions,
    collections: Object.entries(manifest.collections).map(([key, c]) => ({ key, label: c.label })),
  };
}

// ── the plugin ────────────────────────────────────────────────────────────

const plugin = definePlugin({
  async setup(ctx) {
    let cached: { url: string; at: number; catalog: Catalog } | null = null;

    async function catalogUrl(): Promise<string> {
      const config = await ctx.config.get();
      return typeof config.catalogUrl === "string" && config.catalogUrl.trim() ? config.catalogUrl.trim() : DEFAULT_CATALOG_URL;
    }

    async function loadCatalog(force = false): Promise<Catalog & { url: string; error: string | null }> {
      const url = await catalogUrl();
      if (!force && cached && cached.url === url && Date.now() - cached.at < CATALOG_TTL_MS) {
        return { ...cached.catalog, url, error: null };
      }
      try {
        const response = await ctx.http.fetch(url, { headers: { accept: "application/json" } });
        if (!response.ok) throw new Error(`The catalog answered HTTP ${response.status}.`);
        const catalog = parseCatalog(await response.json());
        for (const problem of catalog.problems) {
          ctx.logger.warn("Skipped a catalog entry", { index: problem.index, id: problem.id, message: problem.message });
        }
        cached = { url, at: Date.now(), catalog };
        return { ...catalog, url, error: null };
      } catch (error) {
        const message = `Could not read the catalog at ${url}: ${(error as Error).message}`;
        ctx.logger.error(message);
        // Keep serving the last good copy rather than emptying every store.
        if (cached && cached.url === url) return { ...cached.catalog, url, error: message };
        return { apps: [], problems: [], fetchedAt: new Date().toISOString(), url, error: message };
      }
    }

    async function listInstalls(companyId: string): Promise<InstallRow[]> {
      return ctx.db.query<InstallRow>(
        `SELECT id, company_id, app_id, app_version, name, manifest, config, granted_permissions, created_at, updated_at
         FROM ${DB}.installs WHERE company_id = $1 ORDER BY created_at`,
        [companyId],
      );
    }

    async function getInstall(companyId: string, installId: string): Promise<InstallRow> {
      const rows = await ctx.db.query<InstallRow>(
        `SELECT id, company_id, app_id, app_version, name, manifest, config, granted_permissions, created_at, updated_at
         FROM ${DB}.installs WHERE company_id = $1 AND id = $2`,
        [companyId, installId],
      );
      if (!rows[0]) throw new Error("That app is not in this workspace.");
      return rows[0];
    }

    function collectionOf(manifest: ModuleManifest, key: string) {
      const collection = manifest.collections[key];
      if (!collection) throw new Error(`This app has no "${key}" list.`);
      return collection;
    }

    // ── reads ──────────────────────────────────────────────────────────────

    /** Everything the Store tab needs: the catalog, and what this workspace already has. */
    ctx.data.register(DATA_KEYS.store, async (params) => {
      const companyId = requireCompanyParam(params);
      const [catalog, installs] = await Promise.all([loadCatalog(), listInstalls(companyId)]);
      const byApp = new Map(installs.map((row) => [row.app_id, row]));
      const listed = new Set(catalog.apps.map((app) => app.id));

      return {
        catalogUrl: catalog.url,
        catalogError: catalog.error,
        catalogProblems: catalog.problems,
        fetchedAt: catalog.fetchedAt,
        apps: catalog.apps.map((app) => {
          const row = byApp.get(app.id);
          return {
            ...summary(app),
            installed: row ? { id: row.id, version: row.app_version, name: row.name } : null,
            updateAvailable: row ? compareVersions(app.version, row.app_version) > 0 : false,
            newPermissions: row ? newPermissions(row.granted_permissions, app) : [],
          };
        }),
        // Apps this workspace has that the catalog no longer lists: they keep working.
        unlisted: installs
          .filter((row) => !listed.has(row.app_id))
          .map((row) => ({ id: row.id, appId: row.app_id, name: row.name, version: row.app_version })),
      };
    });

    /** One installed app: its manifest, settings and entries. */
    ctx.data.register(DATA_KEYS.app, async (params) => {
      const companyId = requireCompanyParam(params);
      const row = await getInstall(companyId, str(params.installId, "An app"));
      const manifest = installedManifest(row);
      const records = await ctx.db.query<RecordRow & { collection: string }>(
        `SELECT id, collection, data, position, created_at, updated_at
         FROM ${DB}.records WHERE install_id = $1 AND company_id = $2
         ORDER BY collection, position, created_at DESC`,
        [row.id, companyId],
      );
      const catalog = await loadCatalog();
      const latest = catalog.apps.find((app) => app.id === row.app_id);
      const grouped: Record<string, RecordRow[]> = {};
      for (const key of Object.keys(manifest.collections)) grouped[key] = [];
      for (const record of records) (grouped[record.collection] ??= []).push(record);

      return {
        install: { id: row.id, name: row.name, version: row.app_version, config: row.config, grantedPermissions: row.granted_permissions },
        manifest,
        records: grouped,
        update: latest && compareVersions(latest.version, row.app_version) > 0
          ? { version: latest.version, newPermissions: newPermissions(row.granted_permissions, latest) }
          : null,
      };
    });

    // ── installing ─────────────────────────────────────────────────────────

    /**
     * Add an app to the workspace. The caller must pass back every permission
     * the app declares, which the UI only does after the owner has seen them.
     */
    ctx.actions.register(ACTION_KEYS.install, async (params, context) => {
      const companyId = companyOf(context);
      const appId = str(params.appId, "An app");
      const catalog = await loadCatalog(true);
      const app = catalog.apps.find((entry) => entry.id === appId);
      if (!app) throw new Error("That app is not in the store.");

      const accepted = strings(params.acceptedPermissions);
      const missing = app.permissions.filter((p) => !accepted.includes(p));
      if (missing.length) throw new Error(`Accept what the app needs first: ${missing.join(", ")}.`);

      const id = randomUUID();
      const result = await ctx.db.execute(
        `INSERT INTO ${DB}.installs (id, company_id, app_id, app_version, name, manifest, config, granted_permissions, installed_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, '{}'::jsonb, $7::jsonb, $8)
         ON CONFLICT (company_id, app_id) DO NOTHING`,
        [id, companyId, app.id, app.version, app.name, JSON.stringify(app), JSON.stringify(app.permissions), context.actor.userId],
      );
      if (result.rowCount === 0) throw new Error(`${app.name} is already in this workspace.`);
      return { installId: id };
    });

    /** Remove an app and everything kept in it. */
    ctx.actions.register(ACTION_KEYS.uninstall, async (params, context) => {
      const companyId = companyOf(context);
      const result = await ctx.db.execute(
        `DELETE FROM ${DB}.installs WHERE company_id = $1 AND id = $2`,
        [companyId, str(params.installId, "An app")],
      );
      if (result.rowCount === 0) throw new Error("That app is not in this workspace.");
      return { removed: true };
    });

    /**
     * Move an installed app to the catalog's current version. An update that
     * asks for something new needs it accepted first; nothing is widened silently.
     */
    ctx.actions.register(ACTION_KEYS.update, async (params, context) => {
      const companyId = companyOf(context);
      const row = await getInstall(companyId, str(params.installId, "An app"));
      const catalog = await loadCatalog(true);
      const latest = catalog.apps.find((app) => app.id === row.app_id);
      if (!latest) throw new Error("This app is no longer in the store, so there is nothing to update to.");
      if (compareVersions(latest.version, row.app_version) <= 0) throw new Error("This app is already up to date.");

      const asked = newPermissions(row.granted_permissions, latest);
      const accepted = strings(params.acceptedPermissions);
      const missing = asked.filter((p) => !accepted.includes(p));
      if (missing.length) throw new Error(`This update needs your OK for: ${missing.join(", ")}.`);

      await ctx.db.execute(
        `UPDATE ${DB}.installs
         SET app_version = $3, manifest = $4::jsonb, granted_permissions = $5::jsonb, updated_at = now()
         WHERE company_id = $1 AND id = $2`,
        [companyId, row.id, latest.version, JSON.stringify(latest), JSON.stringify([...new Set([...row.granted_permissions, ...latest.permissions])])],
      );
      return { version: latest.version };
    });

    ctx.actions.register(ACTION_KEYS.rename, async (params, context) => {
      const companyId = companyOf(context);
      const name = str(params.name, "A name").slice(0, 80);
      const result = await ctx.db.execute(
        `UPDATE ${DB}.installs SET name = $3, updated_at = now() WHERE company_id = $1 AND id = $2`,
        [companyId, str(params.installId, "An app"), name],
      );
      if (result.rowCount === 0) throw new Error("That app is not in this workspace.");
      return { name };
    });

    ctx.actions.register(ACTION_KEYS.saveSettings, async (params, context): Promise<FieldResult<Record<string, unknown>>> => {
      const companyId = companyOf(context);
      const row = await getInstall(companyId, str(params.installId, "An app"));
      const result = validateFields(installedManifest(row).settings, obj(params.values));
      if (!result.ok) return result;
      await ctx.db.execute(
        `UPDATE ${DB}.installs SET config = $3::jsonb, updated_at = now() WHERE company_id = $1 AND id = $2`,
        [companyId, row.id, JSON.stringify(result.data)],
      );
      return { ok: true, value: result.data };
    });

    // ── entries inside an app ──────────────────────────────────────────────

    ctx.actions.register(ACTION_KEYS.createRecord, async (params, context): Promise<FieldResult<{ id: string }>> => {
      const companyId = companyOf(context);
      const row = await getInstall(companyId, str(params.installId, "An app"));
      const key = str(params.collection, "A list");
      const result = validateOwnerRecord(collectionOf(installedManifest(row), key), obj(params.data));
      if (!result.ok) return result;

      const [{ next }] = await ctx.db.query<{ next: number }>(
        `SELECT COALESCE(MAX(position), 0) + 1 AS next FROM ${DB}.records WHERE install_id = $1 AND collection = $2`,
        [row.id, key],
      );
      const id = randomUUID();
      await ctx.db.execute(
        `INSERT INTO ${DB}.records (id, install_id, company_id, collection, data, position)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [id, row.id, companyId, key, JSON.stringify(result.data), Number(next) || 1],
      );
      return { ok: true, value: { id } };
    });

    ctx.actions.register(ACTION_KEYS.updateRecord, async (params, context): Promise<FieldResult<{ id: string }>> => {
      const companyId = companyOf(context);
      const row = await getInstall(companyId, str(params.installId, "An app"));
      const key = str(params.collection, "A list");
      const result = validateOwnerRecord(collectionOf(installedManifest(row), key), obj(params.data));
      if (!result.ok) return result;

      const recordId = str(params.recordId, "An entry");
      const updated = await ctx.db.execute(
        `UPDATE ${DB}.records SET data = $5::jsonb, updated_at = now()
         WHERE company_id = $1 AND install_id = $2 AND collection = $3 AND id = $4`,
        [companyId, row.id, key, recordId, JSON.stringify(result.data)],
      );
      if (updated.rowCount === 0) throw new Error("That entry is not in this app.");
      return { ok: true, value: { id: recordId } };
    });

    ctx.actions.register(ACTION_KEYS.deleteRecord, async (params, context) => {
      const companyId = companyOf(context);
      const result = await ctx.db.execute(
        `DELETE FROM ${DB}.records WHERE company_id = $1 AND install_id = $2 AND id = $3`,
        [companyId, str(params.installId, "An app"), str(params.recordId, "An entry")],
      );
      if (result.rowCount === 0) throw new Error("That entry is not in this app.");
      return { removed: true };
    });

    /** Read the catalog now instead of waiting for the cache, after a publish. */
    ctx.actions.register(ACTION_KEYS.refreshCatalog, async () => {
      const catalog = await loadCatalog(true);
      return { apps: catalog.apps.length, problems: catalog.problems, error: catalog.error };
    });

    ctx.logger.info("App Store ready");
  },

  async onHealth() {
    return { status: "ok", message: "App Store ready" };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
