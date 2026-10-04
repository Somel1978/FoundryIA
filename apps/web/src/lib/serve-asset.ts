import "server-only";
import { eq, getDb, releaseAssets, sql } from "@foundry/db";
import { releaseAssetWebStream, releasePackageFile } from "@foundry/storage";
import { isAdmin } from "./auth";

/**
 * Streams a release file and counts the download (not when the admin is
 * signed in). Never cacheable: Cloudflare caches .zip URLs by default, which
 * would serve repeat downloads without reaching us — and without counting.
 */
export async function serveReleaseAsset(
  assetId: string,
  options: { filename?: string; repackedModule?: boolean } = {},
): Promise<Response> {
  const db = getDb();
  const asset = db.query.releaseAssets
    .findFirst({ where: eq(releaseAssets.id, assetId), with: { release: { with: { project: true } } } })
    .sync();
  if (!asset) return new Response("Not found", { status: 404 });

  const visible = asset.release.published && asset.release.project.visibility === "public";
  const admin = await isAdmin();
  if (!visible && !admin) return new Response("Not found", { status: 404 });

  // Foundry module living in a subfolder of the upload: serve the repacked zip.
  const repacked = options.repackedModule ? releasePackageFile(asset.id) : null;
  if (options.repackedModule && !repacked) return new Response("File missing", { status: 404 });
  const stream = repacked?.stream ?? releaseAssetWebStream(asset.id);
  if (!stream) return new Response("File missing", { status: 404 });

  if (!admin) {
    db.update(releaseAssets)
      .set({ downloadCount: sql`${releaseAssets.downloadCount} + 1` })
      .where(eq(releaseAssets.id, asset.id))
      .run();
  }

  return new Response(stream, {
    headers: {
      "Content-Type": repacked ? "application/zip" : asset.contentType,
      "Content-Length": String(repacked?.size ?? asset.size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(options.filename ?? asset.filename)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
