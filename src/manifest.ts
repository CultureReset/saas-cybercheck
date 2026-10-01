import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";
import { DEFAULT_CATALOG_URL, NAMESPACE_SLUG, PAGE_ROUTE, PLUGIN_ID, PLUGIN_VERSION } from "./constants.js";

/**
 * The App Store: every workspace browses the apps listed in your catalog,
 * adds the ones it wants, and keeps its own entries inside each one.
 *
 * Apps are Modular manifests: descriptions of fields, collections and
 * permissions, never code. The store renders every app with one shared
 * runtime, so an app cannot reach outside its own data.
 */
const manifest: PaperclipPluginManifestV1 = {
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
    "instance.settings.register",
  ],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui",
  },
  database: {
    namespaceSlug: NAMESPACE_SLUG,
    migrationsDir: "migrations",
    coreReadTables: ["companies"],
  },
  instanceConfigSchema: {
    type: "object",
    properties: {
      catalogUrl: {
        type: "string",
        title: "Catalog URL",
        description: "Where the list of published apps lives. Every workspace sees what this file lists.",
        default: DEFAULT_CATALOG_URL,
      },
    },
  },
  ui: {
    slots: [
      {
        type: "page",
        id: "app-store-page",
        displayName: "App Store",
        exportName: "StorePage",
        routePath: PAGE_ROUTE,
      },
      {
        type: "sidebar",
        id: "app-store-sidebar",
        displayName: "App Store",
        exportName: "StoreSidebarLink",
      },
    ],
  },
};

export default manifest;
