import "server-only";
import { and, eq, getDb, isNotNull, projects } from "@foundry/db";
import { isInternalTarget, readSnapshotFileRaw, readSnapshotLinks } from "@foundry/storage";

/**
 * A shared package's original location: the folder it lives in where dev code is built. Links in
 * projects' dev code that point under it resolve to the package.
 */

/** Normalises an original location; null unless it's an absolute path. */
export function cleanOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/\/+$/, "");
  return v.startsWith("/") && v.length > 1 && v.length <= 500 ? v : null;
}

/** The "origin" a shared package declares in its own dev.json, if any. */
export async function originFromDevJson(snapshotId: string): Promise<string | null> {
  const raw = await readSnapshotFileRaw(snapshotId, "dev.json").catch(() => null);
  if (!raw) return null;
  try {
    return cleanOrigin((JSON.parse(raw.toString("utf8")) as { origin?: unknown }).origin);
  } catch {
    return null;
  }
}

export type PackageLink = {
  projectId: string;
  projectName: string;
  link: string;
  target: string;
  /** Resolves to the package with the current original location. */
  resolves: boolean;
  /** The original location this link implies (the target up to the package's folder). */
  implied: string | null;
};

/** Links in projects' live dev code that point at this package (or look like they mean to). */
export async function linksToPackage(slug: string, origin: string | null): Promise<PackageLink[]> {
  const rows = getDb()
    .select({ id: projects.id, name: projects.name, dev: projects.devSnapshotId })
    .from(projects)
    .where(and(eq(projects.kind, "project"), isNotNull(projects.devSnapshotId)))
    .all();
  const folder = new RegExp(`^(.*/${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?:/|$)`);
  const found: PackageLink[] = [];
  for (const row of rows) {
    for (const l of await readSnapshotLinks(row.dev!)) {
      if (isInternalTarget(l.path, l.target)) continue;
      const resolves = Boolean(origin && (l.target === origin || l.target.startsWith(`${origin}/`)));
      const implied = folder.exec(l.target)?.[1] ?? null;
      if (resolves || implied) {
        found.push({ projectId: row.id, projectName: row.name, link: l.path, target: l.target, resolves, implied });
      }
    }
  }
  return found;
}
