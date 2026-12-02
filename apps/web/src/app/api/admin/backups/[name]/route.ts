import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { isAdmin } from "@/lib/auth";
import { backupPath } from "@/lib/backups";

/** Downloads a backup file (admin only). */
export async function GET(_request: Request, ctx: RouteContext<"/api/admin/backups/[name]">) {
  if (!(await isAdmin())) return new Response("Unauthorized", { status: 401 });
  const { name } = await ctx.params;
  const file = backupPath(name);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!file || !info?.isFile()) return new Response("Not found", { status: 404 });
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Length": String(info.size),
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
