import { safeParseManifest, type ModuleManifest } from "./modular/spec.js";

export interface CatalogProblem {
  index: number;
  id: string | null;
  message: string;
}

export interface Catalog {
  apps: ModuleManifest[];
  problems: CatalogProblem[];
  fetchedAt: string;
}

/**
 * Parse a catalog document: `{ "apps": [ <manifest>, ... ] }`.
 *
 * Every entry goes through the same manifest spec Modular uses. A broken entry
 * is reported and skipped, never shown, so one bad publish cannot take the
 * whole store down.
 */
export function parseCatalog(input: unknown, now = new Date()): Catalog {
  const apps: ModuleManifest[] = [];
  const problems: CatalogProblem[] = [];
  const entries = input && typeof input === "object" && Array.isArray((input as { apps?: unknown }).apps)
    ? (input as { apps: unknown[] }).apps
    : null;

  if (!entries) {
    return { apps, problems: [{ index: -1, id: null, message: 'The catalog must be an object with an "apps" array.' }], fetchedAt: now.toISOString() };
  }

  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const id = entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string"
      ? (entry as { id: string }).id
      : null;
    const parsed = safeParseManifest(entry);
    if (!parsed.success) {
      problems.push({ index, id, message: parsed.error.issues.map((i) => `${i.path.join(".") || "app"}: ${i.message}`).join("; ") });
      return;
    }
    if (seen.has(parsed.data.id)) {
      problems.push({ index, id, message: `Duplicate app id "${parsed.data.id}"; only the first is used.` });
      return;
    }
    seen.add(parsed.data.id);
    apps.push(parsed.data);
  });

  return { apps, problems, fetchedAt: now.toISOString() };
}

/** Compare two x.y.z versions. Positive when `a` is newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Permissions the new version asks for that the workspace has not granted yet. */
export function newPermissions(granted: readonly string[], manifest: ModuleManifest): string[] {
  return manifest.permissions.filter((p) => !granted.includes(p));
}
