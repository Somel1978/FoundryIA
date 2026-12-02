import { eq, getDb, snapshots } from "@foundry/db";
import { zipSnapshot } from "@foundry/storage";
import { verifyDevDownload } from "@/lib/dev-download";

/** Signed, expiring download of a code upload (symbolic links kept) for get_dev_download. */
export async function GET(_request: Request, ctx: RouteContext<"/api/dev/download/[token]">) {
  const grant = verifyDevDownload((await ctx.params).token);
  if (!grant) return new Response("This download link is invalid or has expired. Ask the agent tool for a new one.", { status: 403 });
  const snap = getDb().select({ id: snapshots.id }).from(snapshots).where(eq(snapshots.id, grant.snapshotId)).get();
  if (!snap) return new Response("Not found", { status: 404 });
  const zip = await zipSnapshot(snap.id, grant.name);
  return new Response(zip as Uint8Array<ArrayBuffer>, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${grant.name}.zip"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
