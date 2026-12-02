import { eq, getDb, projects, snapshots } from "@foundry/db";
import { zipSnapshot } from "@foundry/storage";
import { isAdmin } from "@/lib/auth";

/** Admin-only download of any code upload (public or private dev) as a zip. */
export async function GET(_request: Request, ctx: RouteContext<"/api/admin/snapshots/[id]/archive">) {
  if (!(await isAdmin())) return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  const db = getDb();
  const snap = db.select().from(snapshots).where(eq(snapshots.id, id)).get();
  if (!snap) return new Response("Not found", { status: 404 });
  const project = db.select().from(projects).where(eq(projects.id, snap.projectId)).get()!;
  const name = `${project.slug}-${snap.channel === "dev" ? "dev" : "code"}-${snap.createdAt.toISOString().slice(0, 10)}`;
  const zip = await zipSnapshot(snap.id, name);
  return new Response(zip as Uint8Array<ArrayBuffer>, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}
