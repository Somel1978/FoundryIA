import { liveFoundryRelease, publicOrigin, servedManifest } from "@/lib/foundry";
import { jsonResponse, notFound } from "@/lib/foundry-routes";
import { findViewableProject } from "@/lib/projects";

/**
 * Stable Foundry VTT manifest URL — what users paste into "Install Module".
 * Always describes the latest published release; Foundry re-reads it to
 * check for updates.
 */
export async function GET(request: Request, ctx: RouteContext<"/p/[slug]/module.json">) {
  const project = await findViewableProject((await ctx.params).slug);
  if (!project) return notFound("Project not found.");
  const release = liveFoundryRelease(project.id);
  const manifest = release && servedManifest(project, release, publicOrigin(request.headers));
  if (!manifest) return notFound("No published release with a Foundry VTT module yet.");
  return jsonResponse(manifest);
}
