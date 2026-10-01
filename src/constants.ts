export const PLUGIN_ID = "culturereset.paperclip-store";
export const PLUGIN_VERSION = "0.1.0";

/**
 * Host-derived database schema for this plugin: `plugin_<slug>_<sha256(id)[:10]>`.
 * The migrations name it literally, so it must change if PLUGIN_ID does.
 */
export const NAMESPACE_SLUG = "app_store";
export const DB = "plugin_app_store_a3cb3f71cc";

/** The catalog: the list of apps you publish. Change it to publish, update or pull an app. */
export const DEFAULT_CATALOG_URL =
  "https://raw.githubusercontent.com/CultureReset/Universal-dashboard-/main/catalog.json";

/** How long a fetched catalog is reused before it is read again. */
export const CATALOG_TTL_MS = 60_000;

export const PAGE_ROUTE = "store";

export const DATA_KEYS = {
  store: "store",
  app: "app",
} as const;

export const ACTION_KEYS = {
  install: "install",
  uninstall: "uninstall",
  update: "update",
  rename: "rename",
  saveSettings: "save-settings",
  createRecord: "create-record",
  updateRecord: "update-record",
  deleteRecord: "delete-record",
  refreshCatalog: "refresh-catalog",
} as const;
