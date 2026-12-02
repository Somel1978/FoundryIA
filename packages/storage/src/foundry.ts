import { unzipSync, zipSync, type Zippable } from "fflate";

/**
 * Foundry VTT module packages.
 *
 * Foundry installs a module from a manifest URL: it reads `module.json`,
 * downloads the zip named in its `download` field and unpacks it into
 * Data/modules/<id>/. Update checks re-read the `manifest` URL and compare
 * `version`. The zip Foundry receives must carry module.json at its root.
 *
 * Release zips may hold the module in a subfolder next to other things (e.g.
 * `module/` + `plugin/`); then `root` names that folder and Foundry is served
 * a repacked zip of just its contents (see repackFoundryModule).
 */

export interface FoundryModuleManifest {
  id: string;
  title: string;
  version: string;
  compatibility?: { minimum?: string | number; verified?: string | number; maximum?: string | number };
  manifest?: string;
  download?: string;
  url?: string;
  bugs?: string;
  changelog?: string;
  [key: string]: unknown;
}

export type FoundryInspection =
  | { ok: true; manifest: FoundryModuleManifest; raw: string; warnings: string[]; root: string }
  | { ok: false; errors: string[] };

/** Foundry package ids: lower-case letters, numbers and hyphens. */
export const FOUNDRY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function decode(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
}

/** Reads and validates the module.json inside a release zip. */
export function inspectFoundryModuleZip(zip: Uint8Array): FoundryInspection {
  let entries: Record<string, Uint8Array>;
  try {
    // Only inflate manifest candidates, not the whole archive.
    entries = unzipSync(zip, {
      filter: (f) => /(^|\/)module\.json$/.test(f.name) && !isJunkPath(f.name) && f.originalSize < 1024 * 1024,
    });
  } catch {
    return { ok: false, errors: ["This file isn't a valid zip archive."] };
  }
  const candidates = Object.keys(entries).sort((a, b) => depth(a) - depth(b));
  if (candidates.length === 0) return { ok: false, errors: ["No module.json found in the zip."] };
  const [first, second] = candidates;
  if (second && depth(second) === depth(first!)) {
    return {
      ok: false,
      errors: [`The zip has more than one module.json at the same level (${first}, ${second}); keep one module per zip.`],
    };
  }
  const root = first!.slice(0, -"module.json".length); // "" or "module/"
  const manifestBytes = entries[first!]!;

  const raw = decode(manifestBytes);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return { ok: false, errors: [`module.json is not valid JSON: ${(err as Error).message}`] };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: ["module.json must contain a JSON object."] };
  }

  const m = data as Record<string, unknown>;
  const errors: string[] = [];
  const warnings: string[] = [];
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

  const id = str(m.id) || str(m.name); // `name` was the id field before Foundry v10
  if (!id) errors.push('module.json has no "id".');
  else if (!FOUNDRY_ID_PATTERN.test(id)) {
    errors.push(`"id" must be lower-case letters, numbers and hyphens (got "${id}").`);
  } else if (!str(m.id)) {
    warnings.push('module.json uses the legacy "name" field; Foundry v10+ expects "id".');
  }
  if (!str(m.title)) errors.push('module.json has no "title".');
  if (!str(m.version)) errors.push('module.json has no "version" — Foundry compares it to detect updates.');

  const compat = m.compatibility as FoundryModuleManifest["compatibility"] | undefined;
  if (!compat || typeof compat !== "object" || (!compat.minimum && !compat.verified)) {
    warnings.push('No "compatibility" (minimum/verified Foundry version). Foundry will flag the module as unverified.');
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    raw,
    warnings,
    root,
    manifest: { ...(m as object), id, title: str(m.title), version: str(m.version) } as FoundryModuleManifest,
  };
}

const depth = (p: string) => p.split("/").length;

/** macOS/Windows archive clutter that should never reach Foundry. */
function isJunkPath(p: string): boolean {
  return p.split("/").some((seg) => seg === "__MACOSX" || seg === ".DS_Store" || seg === "Thumbs.db");
}

/** A zip of just `root`'s contents, with module.json at the top — what Foundry expects. */
export function repackFoundryModule(zip: Uint8Array, root: string): Uint8Array {
  const entries = unzipSync(zip, { filter: (f) => f.name.startsWith(root) && !f.name.endsWith("/") && !isJunkPath(f.name) });
  const out: Zippable = {};
  for (const [name, data] of Object.entries(entries)) out[name.slice(root.length)] = data;
  return zipSync(out, { level: 6 });
}

/**
 * Same comparison Foundry uses for update checks: dotted numeric parts,
 * falling back to string comparison for non-numeric parts.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = String(candidate).split(".");
  const b = String(current).split(".");
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? "0";
    const y = b[i] ?? "0";
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx > ny;
    } else if (x !== y) {
      return x > y;
    }
  }
  return false;
}

/**
 * The release Foundry installs/updates to: among published releases with a
 * module package, the highest module version (ties → most recently published).
 */
export function pickLiveRelease<T extends { packageVersion: string | null; publishedAt: Date | null }>(
  candidates: T[],
): T | undefined {
  return candidates.reduce<T | undefined>((best, r) => {
    if (!r.packageVersion) return best;
    if (!best) return r;
    if (isNewerVersion(r.packageVersion, best.packageVersion ?? "")) return r;
    if (r.packageVersion === best.packageVersion && (r.publishedAt?.getTime() ?? 0) > (best.publishedAt?.getTime() ?? 0)) return r;
    return best;
  }, undefined);
}
