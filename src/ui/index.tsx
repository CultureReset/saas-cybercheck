import { useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  Spinner,
  useHostNavigation,
  usePluginAction,
  usePluginData,
  usePluginToast,
  type PluginPageProps,
  type PluginSidebarProps,
} from "@paperclipai/plugin-sdk/ui";
import { ACTION_KEYS, DATA_KEYS, PAGE_ROUTE } from "../constants.js";
import { PERMISSION_COPY, type ModuleCollection, type ModuleField, type ModuleManifest, type ModulePermission } from "../modular/spec.js";
import { formatValue } from "../modular/format.js";
import type { FieldValue } from "../modular/values.js";

// ── data shapes from the worker ───────────────────────────────────────────

interface StoreApp {
  id: string;
  version: string;
  name: string;
  tagline: string;
  description: string;
  icon: string;
  accent: string;
  category: string;
  pricing: { model: string; amountCents: number; interval?: string };
  permissions: ModulePermission[];
  collections: { key: string; label: string }[];
  installed: { id: string; version: string; name: string } | null;
  updateAvailable: boolean;
  newPermissions: ModulePermission[];
}

interface StoreData {
  catalogUrl: string;
  catalogError: string | null;
  catalogProblems: { index: number; id: string | null; message: string }[];
  apps: StoreApp[];
  unlisted: { id: string; appId: string; name: string; version: string }[];
}

interface RecordRow {
  id: string;
  data: Record<string, FieldValue>;
  created_at: string;
}

interface AppData {
  install: { id: string; name: string; version: string; config: Record<string, FieldValue>; grantedPermissions: string[] };
  manifest: ModuleManifest;
  records: Record<string, RecordRow[]>;
  update: { version: string; newPermissions: ModulePermission[] } | null;
}

type FieldResult = { ok: true } | { ok: false; errors: Record<string, string> };

// ── styles (host theme tokens) ────────────────────────────────────────────

const page: CSSProperties = { display: "grid", gap: 16, padding: 16, maxWidth: 1100 };
const card: CSSProperties = { border: "1px solid var(--border)", borderRadius: 12, padding: 14, background: "var(--card)" };
const muted: CSSProperties = { color: "var(--muted-foreground)", fontSize: 13 };
const row: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 };
const grid: CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" };
const input: CSSProperties = {
  border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px", fontSize: 13,
  background: "var(--background)", color: "var(--foreground)", width: "100%", boxSizing: "border-box",
};
const button: CSSProperties = {
  border: "1px solid var(--border)", borderRadius: 8, padding: "6px 12px", fontSize: 13,
  background: "var(--background)", color: "var(--foreground)", cursor: "pointer",
};
const primary: CSSProperties = { ...button, background: "var(--primary)", color: "var(--primary-foreground)", borderColor: "var(--primary)" };
const danger: CSSProperties = { ...button, color: "var(--destructive)" };

function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

function price(p: StoreApp["pricing"]): string {
  if (p.model === "free" || !p.amountCents) return "Free";
  const amount = `$${(p.amountCents / 100).toFixed(p.amountCents % 100 ? 2 : 0)}`;
  return p.model === "subscription" ? `${amount}/${p.interval ?? "month"}` : amount;
}

function AppIcon({ icon, accent, size = 40 }: { icon: string; accent: string; size?: number }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: 10, display: "grid", placeItems: "center", flexShrink: 0,
      fontSize: size * 0.55, background: `color-mix(in srgb, ${accent} 18%, transparent)`,
    }}>{icon}</div>
  );
}

// ── permissions prompt ────────────────────────────────────────────────────

function Consent({ title, permissions, busy, onAccept, onCancel }: {
  title: string;
  permissions: ModulePermission[];
  busy: boolean;
  onAccept: () => void;
  onCancel: () => void;
}) {
  return (
    <div style={{ ...card, display: "grid", gap: 10, borderColor: "var(--primary)" }}>
      <strong>{title}</strong>
      {permissions.length > 0 ? (
        <>
          <span style={muted}>This app will be able to:</span>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {permissions.map((p) => <li key={p}>{PERMISSION_COPY[p] ?? p}</li>)}
          </ul>
        </>
      ) : <span style={muted}>Nothing new is asked for.</span>}
      <div style={row}>
        <button type="button" style={primary} disabled={busy} onClick={onAccept}>{busy ? "Working…" : "Allow and continue"}</button>
        <button type="button" style={button} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

// ── one field ─────────────────────────────────────────────────────────────

function FieldInput({ field, value, error, onChange }: {
  field: ModuleField;
  value: FieldValue;
  error?: string;
  onChange: (value: FieldValue) => void;
}) {
  const text = value === null || value === undefined ? "" : String(value);
  let control: ReactNode;
  switch (field.type) {
    case "longtext":
      control = <textarea style={{ ...input, minHeight: 80 }} value={text} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "boolean":
      control = <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
      break;
    case "select":
      control = (
        <select style={input} value={text} onChange={(e) => onChange(e.target.value || null)}>
          <option value="" />
          {(field.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    case "number":
    case "money":
      control = <input style={input} type="number" step={field.type === "money" ? "0.01" : "any"} value={text} placeholder={field.placeholder}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />;
      break;
    default: {
      const type = ({ date: "date", time: "time", email: "email", phone: "tel", url: "url", image: "url", color: "color" } as Record<string, string>)[field.type] ?? "text";
      control = <input style={input} type={type} value={text} placeholder={field.type === "image" ? "Image link (https://…)" : field.placeholder}
        onChange={(e) => onChange(e.target.value)} />;
    }
  }
  return (
    <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
      <span>{field.label}{field.required ? " *" : ""}</span>
      {control}
      {field.help && <span style={muted}>{field.help}</span>}
      {error && <span style={{ color: "var(--destructive)", fontSize: 12 }}>{error}</span>}
    </label>
  );
}

function FieldsForm({ fields, initial, submitLabel, onSubmit, onCancel }: {
  fields: ModuleField[];
  initial: Record<string, FieldValue>;
  submitLabel: string;
  onSubmit: (values: Record<string, FieldValue>) => Promise<FieldResult>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<Record<string, FieldValue>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await onSubmit(values);
      setErrors(result.ok ? {} : result.errors);
    } catch {
      // The caller already showed a toast; keep what was typed.
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {fields.map((f) => (
          <FieldInput key={f.key} field={f} value={values[f.key] ?? null} error={errors[f.key]}
            onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} />
        ))}
      </div>
      <div style={row}>
        <button type="submit" style={primary} disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        {onCancel && <button type="button" style={button} onClick={onCancel} disabled={busy}>Cancel</button>}
      </div>
    </form>
  );
}

function blank(collection: ModuleCollection): Record<string, FieldValue> {
  return Object.fromEntries(collection.fields.map((f) => [
    f.key,
    f.defaultValue !== undefined ? (f.defaultValue as FieldValue) : f.type === "boolean" ? false : null,
  ]));
}

// ── an installed app ──────────────────────────────────────────────────────

function CollectionView({ companyId, installId, collectionKey, collection, rows, onChanged }: {
  companyId: string;
  installId: string;
  collectionKey: string;
  collection: ModuleCollection;
  rows: RecordRow[];
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<RecordRow | "new" | null>(null);
  const createRecord = usePluginAction(ACTION_KEYS.createRecord);
  const updateRecord = usePluginAction(ACTION_KEYS.updateRecord);
  const deleteRecord = usePluginAction(ACTION_KEYS.deleteRecord);
  const toast = usePluginToast();
  const title = collection.fields.find((f) => f.key === collection.titleField);
  const subtitle = collection.fields.find((f) => f.key === collection.subtitleField);

  async function save(values: Record<string, FieldValue>): Promise<FieldResult> {
    try {
      const result = (editing === "new"
        ? await createRecord({ companyId, installId, collection: collectionKey, data: values })
        : await updateRecord({ companyId, installId, collection: collectionKey, recordId: (editing as RecordRow).id, data: values })) as FieldResult;
      if (result.ok) {
        toast({ title: editing === "new" ? `${collection.labelSingular} added` : "Saved", tone: "success" });
        setEditing(null);
        onChanged();
      }
      return result;
    } catch (error) {
      toast({ title: "That did not save", body: errorText(error), tone: "error" });
      throw error;
    }
  }

  return (
    <section style={{ ...card, display: "grid", gap: 10 }}>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <strong>{collection.label} <span style={muted}>({rows.length})</span></strong>
        {!editing && <button type="button" style={primary} onClick={() => setEditing("new")}>Add {collection.labelSingular.toLowerCase()}</button>}
      </div>
      {editing && (
        <FieldsForm
          key={editing === "new" ? "new" : editing.id}
          fields={collection.fields}
          initial={editing === "new" ? blank(collection) : { ...blank(collection), ...editing.data }}
          submitLabel={editing === "new" ? `Add ${collection.labelSingular.toLowerCase()}` : "Save"}
          onSubmit={save}
          onCancel={() => setEditing(null)}
        />
      )}
      {rows.length === 0 && !editing && <span style={muted}>Nothing here yet.</span>}
      {rows.map((r) => (
        <div key={r.id} style={{ ...row, justifyContent: "space-between", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
          <div style={{ display: "grid", minWidth: 0 }}>
            <span>{title ? formatValue(title, r.data[title.key] ?? null) || "Untitled" : r.id}</span>
            {subtitle && <span style={muted}>{formatValue(subtitle, r.data[subtitle.key] ?? null)}</span>}
          </div>
          <div style={row}>
            <button type="button" style={button} onClick={() => setEditing(r)}>Edit</button>
            <button type="button" style={danger} onClick={async () => {
              if (!window.confirm("Delete this entry? There is no undo.")) return;
              try {
                await deleteRecord({ companyId, installId, recordId: r.id });
                onChanged();
              } catch (error) {
                toast({ title: "That did not delete", body: errorText(error), tone: "error" });
              }
            }}>Delete</button>
          </div>
        </div>
      ))}
    </section>
  );
}

function AppView({ companyId, installId, onBack }: { companyId: string; installId: string; onBack: () => void }) {
  const app = usePluginData<AppData>(DATA_KEYS.app, { companyId, installId });
  const update = usePluginAction(ACTION_KEYS.update);
  const uninstall = usePluginAction(ACTION_KEYS.uninstall);
  const saveSettings = usePluginAction(ACTION_KEYS.saveSettings);
  const toast = usePluginToast();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (app.loading && !app.data) return <Spinner label="Opening app" />;
  if (app.error) return <div style={{ ...card, color: "var(--destructive)" }}>{app.error.message} <button style={button} onClick={onBack}>Back</button></div>;
  if (!app.data) return null;
  const { install, manifest, records, update: available } = app.data;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <div style={row}>
          <button type="button" style={button} onClick={onBack}>← All apps</button>
          <AppIcon icon={manifest.icon} accent={manifest.accent} />
          <div style={{ display: "grid" }}>
            <strong style={{ fontSize: 18 }}>{install.name}</strong>
            <span style={muted}>{manifest.tagline} · v{install.version}</span>
          </div>
        </div>
        <button type="button" style={danger} disabled={busy} onClick={async () => {
          if (!window.confirm(`Remove ${install.name} and everything in it? There is no undo.`)) return;
          setBusy(true);
          try {
            await uninstall({ companyId, installId });
            toast({ title: `${install.name} removed`, tone: "success" });
            onBack();
          } catch (error) {
            toast({ title: "That did not remove", body: errorText(error), tone: "error" });
          } finally {
            setBusy(false);
          }
        }}>Remove app</button>
      </div>

      {available && !consent && (
        <div style={{ ...card, ...row, justifyContent: "space-between" }}>
          <span>Version {available.version} is available.</span>
          <button type="button" style={primary} onClick={() => setConsent(true)}>Update</button>
        </div>
      )}
      {available && consent && (
        <Consent
          title={`Update to ${available.version}`}
          permissions={available.newPermissions}
          busy={busy}
          onCancel={() => setConsent(false)}
          onAccept={async () => {
            setBusy(true);
            try {
              await update({ companyId, installId, acceptedPermissions: available.newPermissions });
              toast({ title: `Updated to ${available.version}`, tone: "success" });
              setConsent(false);
              app.refresh();
            } catch (error) {
              toast({ title: "That did not update", body: errorText(error), tone: "error" });
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {manifest.settings.length > 0 && (
        <section style={{ ...card, display: "grid", gap: 10 }}>
          <strong>Settings</strong>
          <FieldsForm
            fields={manifest.settings}
            initial={install.config}
            submitLabel="Save settings"
            onSubmit={async (values) => {
              try {
                const result = (await saveSettings({ companyId, installId, values })) as FieldResult;
                if (result.ok) toast({ title: "Settings saved", tone: "success" });
                return result;
              } catch (error) {
                toast({ title: "That did not save", body: errorText(error), tone: "error" });
                throw error;
              }
            }}
          />
        </section>
      )}

      {Object.entries(manifest.collections).map(([key, collection]) => (
        <CollectionView key={key} companyId={companyId} installId={installId} collectionKey={key}
          collection={collection} rows={records[key] ?? []} onChanged={app.refresh} />
      ))}
    </div>
  );
}

// ── the store ─────────────────────────────────────────────────────────────

function AppCard({ app, companyId, onOpen, onInstalled }: {
  app: StoreApp;
  companyId: string;
  onOpen: (installId: string) => void;
  onInstalled: () => void;
}) {
  const install = usePluginAction(ACTION_KEYS.install);
  const toast = usePluginToast();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <div style={{ ...card, display: "grid", gap: 10, alignContent: "start" }}>
      <div style={row}>
        <AppIcon icon={app.icon} accent={app.accent} />
        <div style={{ display: "grid", minWidth: 0 }}>
          <strong>{app.name}</strong>
          <span style={muted}>{app.category} · {price(app.pricing)}</span>
        </div>
      </div>
      <span style={{ fontSize: 13 }}>{app.tagline}</span>
      {consent ? (
        <Consent
          title={`Add ${app.name}`}
          permissions={app.permissions}
          busy={busy}
          onCancel={() => setConsent(false)}
          onAccept={async () => {
            setBusy(true);
            try {
              const result = (await install({ companyId, appId: app.id, acceptedPermissions: app.permissions })) as { installId: string };
              toast({ title: `${app.name} added`, tone: "success" });
              onInstalled();
              onOpen(result.installId);
            } catch (error) {
              toast({ title: "That did not add", body: errorText(error), tone: "error" });
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : app.installed ? (
        <div style={row}>
          <button type="button" style={button} onClick={() => onOpen(app.installed!.id)}>Open</button>
          {app.updateAvailable && <span style={{ ...muted, color: "var(--primary)" }}>Update to {app.version}</span>}
        </div>
      ) : (
        <div style={row}>
          <button type="button" style={primary} onClick={() => setConsent(true)}>Add</button>
        </div>
      )}
    </div>
  );
}

export function StorePage({ context }: PluginPageProps) {
  const companyId = context.companyId;
  const store = usePluginData<StoreData>(DATA_KEYS.store, companyId ? { companyId } : {});
  const [tab, setTab] = useState<"store" | "mine">("store");
  const [openId, setOpenId] = useState<string | null>(null);

  if (!companyId) return <div style={{ ...page, ...muted }}>Open a workspace to use the App Store.</div>;
  if (openId) {
    return (
      <div style={page}>
        <AppView companyId={companyId} installId={openId} onBack={() => { setOpenId(null); store.refresh(); }} />
      </div>
    );
  }

  const apps = store.data?.apps ?? [];
  const mine = apps.filter((a) => a.installed);
  const tabStyle = (active: boolean): CSSProperties => ({ ...button, ...(active ? { background: "var(--accent)" } : {}) });

  return (
    <div style={page}>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>App Store</h1>
        <div style={row}>
          <button type="button" style={tabStyle(tab === "store")} onClick={() => setTab("store")}>Store</button>
          <button type="button" style={tabStyle(tab === "mine")} onClick={() => setTab("mine")}>
            My apps{mine.length + (store.data?.unlisted.length ?? 0) ? ` (${mine.length + (store.data?.unlisted.length ?? 0)})` : ""}
          </button>
        </div>
      </div>

      {store.loading && !store.data && <Spinner label="Loading the store" />}
      {store.error && <div style={{ ...card, color: "var(--destructive)" }}>{store.error.message}</div>}
      {store.data?.catalogError && <div style={{ ...card, color: "var(--destructive)", fontSize: 13 }}>{store.data.catalogError}</div>}

      {store.data && tab === "store" && (
        apps.length === 0
          ? <div style={{ ...card, ...muted }}>No apps are published yet.</div>
          : <div style={grid}>{apps.map((a) => <AppCard key={a.id} app={a} companyId={companyId} onOpen={setOpenId} onInstalled={store.refresh} />)}</div>
      )}

      {store.data && tab === "mine" && (
        mine.length === 0 && store.data.unlisted.length === 0
          ? <div style={{ ...card, ...muted }}>No apps yet. Add some from the Store tab.</div>
          : (
            <div style={grid}>
              {mine.map((a) => (
                <button key={a.id} type="button" style={{ ...card, ...row, cursor: "pointer", textAlign: "left", color: "var(--foreground)" }} onClick={() => setOpenId(a.installed!.id)}>
                  <AppIcon icon={a.icon} accent={a.accent} />
                  <div style={{ display: "grid" }}>
                    <strong>{a.installed!.name}</strong>
                    <span style={muted}>v{a.installed!.version}{a.updateAvailable ? ` · update to ${a.version}` : ""}</span>
                  </div>
                </button>
              ))}
              {store.data.unlisted.map((u) => (
                <button key={u.id} type="button" style={{ ...card, cursor: "pointer", textAlign: "left", color: "var(--foreground)" }} onClick={() => setOpenId(u.id)}>
                  <strong>{u.name}</strong>
                  <div style={muted}>v{u.version} · no longer in the store, still works</div>
                </button>
              ))}
            </div>
          )
      )}
    </div>
  );
}

export function StoreSidebarLink(_props: PluginSidebarProps) {
  const nav = useHostNavigation();
  const href = nav.resolveHref(`/${PAGE_ROUTE}`);
  const active = typeof window !== "undefined" && window.location.pathname === href;
  return (
    <a
      {...nav.linkProps(`/${PAGE_ROUTE}`)}
      aria-current={active ? "page" : undefined}
      className={[
        "flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium transition-colors",
        active ? "bg-accent text-foreground" : "text-foreground/80 hover:bg-accent/50 hover:text-foreground",
      ].join(" ")}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <path d="M17.5 14v7M14 17.5h7" />
      </svg>
      <span className="flex-1 truncate">App Store</span>
    </a>
  );
}
