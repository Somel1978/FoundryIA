import { findPackageRelease } from "@/lib/foundry-routes";
import { serveReleaseAsset } from "@/lib/serve-asset";

/** The module zip Foundry downloads on install/update (counted in download stats). */
export async function GET(_request: Request, ctx: RouteContext<"/p/[slug]/releases/[tag]/module.zip">) {
  const { slug, tag } = await ctx.params;
  const found = await findPackageRelease(slug, tag);
  if (found instanceof Response) return found;
  const { release } = found;
  return serveReleaseAsset(release.packageAssetId!, {
    filename: `${release.packageId}-${release.packageVersion}.zip`,
    repackedModule: Boolean(release.packageRoot),
  });
}
