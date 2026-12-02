import { revalidatePath } from "next/cache";
import { eq, getDb, projects, snapshots } from "@foundry/db";
import {
  deleteSnapshot,
  StorageLimitError,
  UnsafePathError,
  writeSnapshot,
  writeSnapshotFromZip,
  type InputFile,
} from "@foundry/storage";
import { isAdmin } from "@/lib/auth";
import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { originFromDevJson } from "@/lib/shared-origin";

/**
 * Uploads a new code snapshot, either as a single .zip (`archive`) or as a
 * folder of files (`files` + parallel `paths` with each file's relative path).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/admin/projects/[id]/snapshots">) {
  if (!(await isAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES) {
    return Response.json({ error: `Upload exceeds ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` }, { status: 413 });
  }
  const { id } = await ctx.params;
  const db = getDb();
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

  const fd = await request.formData();
  const message = String(fd.get("message") ?? "").trim().slice(0, 500) || "Code upload";
  const makeCurrent = fd.get("makeCurrent") !== "false";
  // "dev": private development code, never shown on the public site.
  const channel = fd.get("channel") === "dev" || project.kind === "shared" ? "dev" : "public";
  const archive = fd.get("archive");
  const files = fd.getAll("files").filter((f): f is File => f instanceof File);
  const paths = fd.getAll("paths").map(String);

  if (!(archive instanceof File && archive.size > 0) && files.length === 0) {
    return Response.json({ error: "Choose a .zip file or a folder to upload." }, { status: 400 });
  }

  const snap = db.insert(snapshots).values({ projectId: project.id, message, channel }).returning().get();
  try {
    let stats;
    if (archive instanceof File && archive.size > 0) {
      stats = await writeSnapshotFromZip(snap.id, new Uint8Array(await archive.arrayBuffer()));
    } else {
      const input: InputFile[] = [];
      for (const [i, file] of files.entries()) {
        input.push({ path: paths[i] || file.name, data: new Uint8Array(await file.arrayBuffer()) });
      }
      stats = await writeSnapshot(snap.id, input);
    }
    if (stats.fileCount === 0) throw new StorageLimitError("The upload contained no files.");

    db.update(snapshots).set(stats).where(eq(snapshots.id, snap.id)).run();
    if (makeCurrent) {
      db.update(projects)
        .set(channel === "dev" ? { devSnapshotId: snap.id } : { currentSnapshotId: snap.id, updatedAt: new Date() })
        .where(eq(projects.id, project.id))
        .run();
    }
    // A shared package says where it lives in its own dev.json ("origin"); the live version wins.
    let originPath: string | null = null;
    if (project.kind === "shared" && makeCurrent) {
      originPath = await originFromDevJson(snap.id);
      if (originPath && originPath !== project.originPath) {
        db.update(projects).set({ originPath, updatedAt: new Date() }).where(eq(projects.id, project.id)).run();
      }
    }
    revalidatePath("/", "layout");
    return Response.json({ ok: true, snapshotId: snap.id, ...stats, ...(originPath ? { originPath } : {}) });
  } catch (err) {
    db.delete(snapshots).where(eq(snapshots.id, snap.id)).run();
    await deleteSnapshot(snap.id);
    if (err instanceof StorageLimitError || err instanceof UnsafePathError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    console.error(err);
    return Response.json({ error: "Could not read the upload. Is it a valid .zip?" }, { status: 400 });
  }
}
