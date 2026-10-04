import "server-only";
import { and, desc, eq, getDb, isNotNull, ne, releaseAssets, releases, type Project, type Release } from "@foundry/db";
import {
  deleteReleasePackage,
  inspectFoundryModuleZip,
  isNewerVersion,
  readReleaseAsset,
  repackFoundryModule,
  saveReleasePackage,
  type FoundryModuleManifest,
} from "@foundry/storage";
import { configuredPublicUrl } from "./config";

/** Public origin for absolute links: PUBLIC_URL, else what the browser/Foundry used. */
export function publicOrigin(headers: Headers): string {
  const configured = configuredPublicUrl();
  if (configured) return configured;
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost";
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ? "https" : "http";
  return `${proto}://${host}`;
}

export function stableManifestUrl(origin: string, slug: string): string {
  return `${origin}/p/${slug}/module.json`;
}

function releaseBase(origin: string, slug: string, tag: string): string {
  return `${origin}/p/${slug}/releases/${encodeURIComponent(tag)}`;
}

export function versionManifestUrl(origin: string, slug: string, tag: string): string {
  return `${releaseBase(origin, slug, tag)}/module.json`;
}

export function packageZipUrl(origin: string, slug: string, tag: string): string {
  return `${releaseBase(origin, slug, tag)}/module.zip`;
}

/**
 * The release Foundry installs/updates to: the published release with the
 * highest module version (ties → most recently published). Publishing an
 * older hotfix therefore never downgrades what new installs receive.
 */
export function liveFoundryRelease(projectId: string): Release | undefined {
  const candidates = getDb()
    .select()
    .from(releases)
    .where(and(eq(releases.projectId, projectId), eq(releases.published, true), isNotNull(releases.packageAssetId)))
    .orderBy(desc(releases.publishedAt))
    .all();
  return candidates.reduce<Release | undefined>(
    (best, r) => (!best || isNewerVersion(r.packageVersion ?? "", best.packageVersion ?? "") ? r : best),
    undefined,
  );
}

export function parseStoredManifest(release: Release): FoundryModuleManifest | null {
  if (!release.packageManifest) return null;
  try {
    return JSON.parse(release.packageManifest) as FoundryModuleManifest;
  } catch {
    return null;
  }
}

/**
 * module.json as served to Foundry: the file from the zip, with the URLs
 * Foundry relies on pointed at this site. `manifest` always targets the
 * stable "latest" URL so update checks keep working from any version.
 */
export function servedManifest(project: Project, release: Release, origin: string): FoundryModuleManifest | null {
  const manifest = parseStoredManifest(release);
  if (!manifest) return null;
  const projectUrl = `${origin}/p/${project.slug}`;
  return {
    ...manifest,
    manifest: stableManifestUrl(origin, project.slug),
    download: packageZipUrl(origin, project.slug, release.tag),
    url: manifest.url || projectUrl,
    bugs: manifest.bugs || (project.acceptSuggestions ? `${projectUrl}/issues` : undefined),
    changelog: manifest.changelog || `${projectUrl}/releases#${release.tag}`,
  };
}

export function compatibilityLabel(m: FoundryModuleManifest | null): string | null {
  const c = m?.compatibility;
  const min = c?.minimum ? String(c.minimum) : "";
  const top = c?.verified ? String(c.verified) : c?.maximum ? String(c.maximum) : "";
  if (min && top && min !== top) return `Foundry v${min} – v${top}`;
  if (top) return `Foundry v${top}`;
  if (min) return `Foundry v${min}+`;
  return null;
}

export type AttachResult = { ok: true; warnings: string[]; root: string } | { ok: false; errors: string[] };

/**
 * Reads module.json from a release asset (a zip) and, if valid, makes it the
 * release's Foundry package. Refuses ids that differ from the project's other
 * releases, since that would break updates for existing installs.
 */
export async function attachPackage(releaseId: string, assetId: string, bytes?: Uint8Array): Promise<AttachResult> {
  const db = getDb();
  const release = db.select().from(releases).where(eq(releases.id, releaseId)).get();
  const asset = db
    .select()
    .from(releaseAssets)
    .where(and(eq(releaseAssets.id, assetId), eq(releaseAssets.releaseId, releaseId)))
    .get();
  if (!release || !asset) return { ok: false, errors: ["File not found."] };

  const data = bytes ?? (await readReleaseAsset(asset.id));
  if (!data) return { ok: false, errors: ["The file is missing on disk."] };
  const inspection = inspectFoundryModuleZip(data);
  if (!inspection.ok) return inspection;

  const other = db
    .select({ tag: releases.tag, packageId: releases.packageId })
    .from(releases)
    .where(and(eq(releases.projectId, release.projectId), ne(releases.id, release.id)))
    .all()
    .find((r) => r.packageId && r.packageId !== inspection.manifest.id);
  if (other) {
    return {
      ok: false,
      errors: [
        `module.json id is "${inspection.manifest.id}" but release ${other.tag} uses "${other.packageId}". ` +
          "Foundry matches updates by id, so it must stay the same across releases.",
      ],
    };
  }

  // Module in a subfolder (e.g. module/ next to plugin/): Foundry gets a zip of just that folder.
  if (inspection.root) await saveReleasePackage(asset.id, repackFoundryModule(data, inspection.root));
  else await deleteReleasePackage(asset.id);
  if (release.packageAssetId && release.packageAssetId !== asset.id) await deleteReleasePackage(release.packageAssetId);

  db.update(releases)
    .set({
      packageAssetId: asset.id,
      packageManifest: inspection.raw,
      packageId: inspection.manifest.id,
      packageVersion: inspection.manifest.version,
      packageRoot: inspection.root || null,
    })
    .where(eq(releases.id, release.id))
    .run();
  return { ok: true, warnings: inspection.warnings, root: inspection.root };
}

export async function detachPackage(releaseId: string): Promise<void> {
  const db = getDb();
  const release = db.select().from(releases).where(eq(releases.id, releaseId)).get();
  if (release?.packageAssetId) await deleteReleasePackage(release.packageAssetId);
  db.update(releases)
    .set({ packageAssetId: null, packageManifest: null, packageId: null, packageVersion: null, packageRoot: null })
    .where(eq(releases.id, releaseId))
    .run();
}

/** Warnings that depend on the rest of the project (shown on the admin release page). */
export function packageWarnings(project: Project, release: Release): string[] {
  const manifest = parseStoredManifest(release);
  if (!manifest) return [];
  const warnings: string[] = [];
  const tagVersion = release.tag.replace(/^v/i, "");
  if (manifest.version !== tagVersion) {
    warnings.push(
      `module.json says version "${manifest.version}" but the release tag is "${release.tag}". Foundry shows and compares the module.json version.`,
    );
  }
  const newestOther = getDb()
    .select()
    .from(releases)
    .where(and(eq(releases.projectId, project.id), eq(releases.published, true), ne(releases.id, release.id)))
    .all()
    .filter((r) => r.packageVersion)
    .sort((a, b) => (isNewerVersion(a.packageVersion!, b.packageVersion!) ? -1 : 1))[0];
  if (newestOther && !isNewerVersion(manifest.version, newestOther.packageVersion!)) {
    warnings.push(
      `Version ${manifest.version} is not newer than ${newestOther.packageVersion} (release ${newestOther.tag}). ` +
        "It won't be served as the latest version, and Foundry only offers updates when the version goes up.",
    );
  }
  if (project.visibility !== "public") {
    warnings.push("The project is private, so Foundry can't reach the manifest link yet.");
  }
  return warnings;
}
