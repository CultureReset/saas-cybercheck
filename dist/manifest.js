// src/constants.ts
var PLUGIN_ID = "culturereset.paperclip-store";
var PLUGIN_VERSION = "0.1.0";
var NAMESPACE_SLUG = "app_store";
var DEFAULT_CATALOG_URL = "https://raw.githubusercontent.com/CultureReset/Universal-dashboard-/main/catalog.json";
var PAGE_ROUTE = "store";

// src/manifest.ts
var manifest = {
  id: PLUGIN_ID,
  apiVersion: 1,
  version: PLUGIN_VERSION,
  displayName: "App Store",
  description: "Browse, add and manage apps in each workspace. Apps come from your catalog.",
  author: "CultureReset",
  categories: ["ui"],
  capabilities: [
    "http.outbound",
    "database.namespace.migrate",
    "database.namespace.read",
    "database.namespace.write",
    "ui.page.register",
    "ui.sidebar.register",
    "instance.settings.register"
  ],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui"
  },
  database: {
    namespaceSlug: NAMESPACE_SLUG,
    migrationsDir: "migrations",
    coreReadTables: ["companies"]
  },
  instanceConfigSchema: {
    type: "object",
    properties: {
      catalogUrl: {
        type: "string",
        title: "Catalog URL",
        description: "Where the list of published apps lives. Every workspace sees what this file lists.",
        default: DEFAULT_CATALOG_URL
      }
    }
  },
  ui: {
    slots: [
      {
        type: "page",
        id: "app-store-page",
        displayName: "App Store",
        exportName: "StorePage",
        routePath: PAGE_ROUTE
      },
      {
        type: "sidebar",
        id: "app-store-sidebar",
        displayName: "App Store",
        exportName: "StoreSidebarLink"
      }
    ]
  }
};
var manifest_default = manifest;
export {
  manifest_default as default
};
//# sourceMappingURL=manifest.js.map
