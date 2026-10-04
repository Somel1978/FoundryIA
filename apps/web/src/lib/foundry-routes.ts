import "server-only";
import { and, eq, getDb, releases, type Project, type Release } from "@foundry/db";
import { isAdmin } from "./auth";
import { findViewableProject } from "./projects";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  // Always revalidate so a newly published release is seen by the next update check.
  "Cache-Control": "no-cache",
  // Foundry fetches server-side, but browser-based tools (e.g. package browsers) may not.
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), { status, headers: JSON_HEADERS });
}

export function notFound(message: string): Response {
  return jsonResponse({ error: message }, 404);
}

function decodeTag(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Project + one release (by tag) that has a Foundry package, if visible to this request. */
export async function findPackageRelease(
  slug: string,
  rawTag: string,
): Promise<{ project: Project; release: Release } | Response> {
  const project = await findViewableProject(slug);
  if (!project) return notFound("Project not found.");
  const tag = decodeTag(rawTag);
  if (!tag) return notFound("Release not found.");
  const release = getDb()
    .select()
    .from(releases)
    .where(and(eq(releases.projectId, project.id), eq(releases.tag, tag)))
    .get();
  if (!release || (!release.published && !(await isAdmin()))) return notFound("Release not found.");
  if (!release.packageAssetId || !release.packageManifest) {
    return notFound("This release has no Foundry VTT module package.");
  }
  return { project, release };
}
