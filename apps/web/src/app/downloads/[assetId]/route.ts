import { serveReleaseAsset } from "@/lib/serve-asset";

export async function GET(_req: Request, ctx: RouteContext<"/downloads/[assetId]">) {
  return serveReleaseAsset((await ctx.params).assetId);
}
