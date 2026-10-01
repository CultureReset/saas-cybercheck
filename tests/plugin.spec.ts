import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { createTestHarness } from "@paperclipai/plugin-sdk/testing";
import manifest from "../src/manifest.js";
import plugin from "../src/worker.js";
import { compareVersions, newPermissions, parseCatalog } from "../src/catalog.js";
import { DB } from "../src/constants.js";

const catalog = JSON.parse(readFileSync(new URL("./fixtures/catalog.json", import.meta.url), "utf8"));
const faq = catalog.apps.find((a: { id: string }) => a.id === "faq");

function serveCatalog(doc: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(doc), { status: 200 })));
}

afterEach(() => vi.unstubAllGlobals());

describe("catalog", () => {
  it("accepts Modular manifests and skips broken entries without losing the rest", () => {
    const parsed = parseCatalog({ apps: [faq, { id: "Bad Id" }, faq] });
    expect(parsed.apps.map((a) => a.id)).toEqual(["faq"]);
    expect(parsed.problems).toHaveLength(2);
    expect(parsed.problems[1].message).toMatch(/Duplicate/);
  });

  it("rejects a document without an apps array", () => {
    expect(parseCatalog({ nope: true }).problems[0].message).toMatch(/"apps" array/);
  });

  it("compares versions and finds newly asked permissions", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(newPermissions(["store_records"], { ...faq, permissions: ["store_records", "public_page"] })).toEqual(["public_page"]);
  });
});

describe("store worker (no database)", () => {
  it("declares its pages, database and only the capabilities it uses", () => {
    expect(manifest.ui?.slots?.map((s) => s.type)).toEqual(["page", "sidebar"]);
    expect(manifest.database?.migrationsDir).toBe("migrations");
    expect(manifest.capabilities).toEqual(expect.arrayContaining(["http.outbound", "database.namespace.write"]));
  });

  it("refuses to install until every permission is accepted", async () => {
    serveCatalog(catalog);
    const harness = createTestHarness({ manifest });
    await plugin.definition.setup(harness.ctx);
    await expect(
      harness.performAction("install", { appId: "faq", acceptedPermissions: ["store_records"] }, { companyId: "c1" }),
    ).rejects.toThrow(/Accept what the app needs first: public_page, generate_qr/);
    expect(harness.dbExecutes).toHaveLength(0);
  });

  it("refuses to act without a host-authorised workspace", async () => {
    serveCatalog(catalog);
    const harness = createTestHarness({ manifest });
    await plugin.definition.setup(harness.ctx);
    await expect(harness.performAction("install", { appId: "faq", acceptedPermissions: faq.permissions }))
      .rejects.toThrow(/inside a workspace/);
  });

  it("reports an unreachable catalog instead of failing the store", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 404 })));
    const harness = createTestHarness({ manifest });
    await plugin.definition.setup(harness.ctx);
    const store = await harness.getData<{ apps: unknown[]; catalogError: string }>("store", { companyId: "c1" });
    expect(store.apps).toEqual([]);
    expect(store.catalogError).toMatch(/HTTP 404/);
  });
});

/**
 * The real thing against Postgres: the migration, then install, entries,
 * update and removal through the worker's own SQL. Runs when
 * STORE_TEST_DATABASE_URL points at a database it may create a schema in.
 */
const databaseUrl = process.env.STORE_TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)("store worker against Postgres", () => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const company = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";

  beforeAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${DB} CASCADE`);
    await pool.query("CREATE TABLE IF NOT EXISTS public.companies (id uuid PRIMARY KEY)");
    await pool.query("INSERT INTO public.companies (id) VALUES ($1), ($2) ON CONFLICT DO NOTHING", [company, other]);
    await pool.query(`CREATE SCHEMA ${DB}`);
    await pool.query(readFileSync(new URL("../migrations/001_store.sql", import.meta.url), "utf8"));
  });

  afterAll(async () => {
    await pool.query(`DROP SCHEMA IF EXISTS ${DB} CASCADE`);
    await pool.end();
  });

  async function harness() {
    const h = createTestHarness({ manifest });
    h.ctx.db.query = async (sql, params) => (await pool.query(sql, params as unknown[])).rows;
    h.ctx.db.execute = async (sql, params) => ({ rowCount: (await pool.query(sql, params as unknown[])).rowCount ?? 0 });
    await plugin.definition.setup(h.ctx);
    return h;
  }

  it("installs, keeps entries, updates with consent, and removes", async () => {
    serveCatalog(catalog);
    const h = await harness();

    const { installId } = await h.performAction<{ installId: string }>(
      "install", { appId: "faq", acceptedPermissions: faq.permissions }, { companyId: company },
    );
    await expect(h.performAction("install", { appId: "faq", acceptedPermissions: faq.permissions }, { companyId: company }))
      .rejects.toThrow(/already in this workspace/);

    const bad = await h.performAction<{ ok: boolean; errors?: Record<string, string> }>(
      "create-record", { installId, collection: "entries", data: { question: "" } }, { companyId: company },
    );
    expect(bad.ok).toBe(false);
    const good = await h.performAction<{ ok: boolean; value: { id: string } }>(
      "create-record", { installId, collection: "entries", data: { question: "Open late?", answer: "Until 2am.", sneaky: "x" } }, { companyId: company },
    );
    expect(good.ok).toBe(true);

    // Another workspace can neither see nor touch it.
    await expect(h.getData("app", { companyId: other, installId })).rejects.toThrow(/not in this workspace/);
    await expect(h.performAction("delete-record", { installId, recordId: good.value.id }, { companyId: other }))
      .rejects.toThrow(/not in this app/);

    const app = await h.getData<{ records: Record<string, { data: Record<string, unknown> }[]>; update: unknown }>(
      "app", { companyId: company, installId },
    );
    expect(app.records.entries.map((r) => r.data)).toEqual([{ question: "Open late?", answer: "Until 2am.", visible: false }]);
    expect(app.update).toBeNull();

    // Publish 1.1.0 asking for something new: the update needs that OK.
    const v2 = { ...faq, version: "1.1.0", permissions: [...faq.permissions, "collect_submissions"] };
    serveCatalog({ apps: [v2] });
    const h2 = await harness();
    const store = await h2.getData<{ apps: { updateAvailable: boolean; newPermissions: string[] }[] }>("store", { companyId: company });
    expect(store.apps[0]).toMatchObject({ updateAvailable: true, newPermissions: ["collect_submissions"] });
    await expect(h2.performAction("update", { installId, acceptedPermissions: [] }, { companyId: company }))
      .rejects.toThrow(/needs your OK for: collect_submissions/);
    await expect(h2.performAction("update", { installId, acceptedPermissions: ["collect_submissions"] }, { companyId: company }))
      .resolves.toEqual({ version: "1.1.0" });

    await h2.performAction("uninstall", { installId }, { companyId: company });
    const left = await pool.query(`SELECT count(*)::int AS n FROM ${DB}.records`);
    expect(left.rows[0].n).toBe(0);
  });
});
