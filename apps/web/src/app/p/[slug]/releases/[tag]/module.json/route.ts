import { publicOrigin, servedManifest } from "@/lib/foundry";
import { findPackageRelease, jsonResponse, notFound } from "@/lib/foundry-routes";

/** Manifest pinned to one release (its `manifest` field still points at the stable URL). */
export async function GET(request: Request, ctx: RouteContext<"/p/[slug]/releases/[tag]/module.json">) {
  const { slug, tag } = await ctx.params;
  const found = await findPackageRelease(slug, tag);
  if (found instanceof Response) return found;
  const manifest = servedManifest(found.project, found.release, publicOrigin(request.headers));
  return manifest ? jsonResponse(manifest) : notFound("Invalid module.json.");
}
