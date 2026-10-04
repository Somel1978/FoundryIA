import path from "node:path";
import { revalidatePath } from "next/cache";
import { eq, getDb, releaseAssets, releases } from "@foundry/db";
import { guessContentType, saveReleaseAsset } from "@foundry/storage";
import { isAdmin } from "@/lib/auth";
import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { attachPackage } from "@/lib/foundry";

export async function POST(request: Request, ctx: RouteContext<"/api/admin/releases/[id]/assets">) {
  if (!(await isAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES) {
    return Response.json({ error: `Upload exceeds ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` }, { status: 413 });
  }
  const { id } = await ctx.params;
  const db = getDb();
  const release = db.select().from(releases).where(eq(releases.id, id)).get();
  if (!release) return Response.json({ error: "Release not found" }, { status: 404 });

  const files = (await request.formData()).getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return Response.json({ error: "Choose at least one file." }, { status: 400 });

  // Zips are checked for a Foundry VTT module.json; the first valid one becomes
  // the release's module package (unless it already has one).
  let hasPackage = Boolean(release.packageAssetId);
  const notes: { tone: "ok" | "warn"; text: string }[] = [];

  for (const file of files) {
    const filename = path.basename(file.name.replace(/\\/g, "/")).slice(0, 255) || "file";
    const asset = db
      .insert(releaseAssets)
      .values({
        releaseId: release.id,
        filename,
        contentType: guessContentType(filename),
        size: file.size,
      })
      .returning()
      .get();
    const data = new Uint8Array(await file.arrayBuffer());
    await saveReleaseAsset(asset.id, data);

    if (!hasPackage && /\.zip$/i.test(filename)) {
      const result = await attachPackage(release.id, asset.id, data);
      if (result.ok) {
        hasPackage = true;
        const r = db.select().from(releases).where(eq(releases.id, release.id)).get();
        notes.push({
          tone: "ok",
          text:
            `${filename}: Foundry module "${r?.packageId}" v${r?.packageVersion} detected` +
            (result.root ? ` in ${result.root} — Foundry gets a zip of just that folder.` : "."),
        });
        for (const w of result.warnings) notes.push({ tone: "warn", text: w });
      } else {
        notes.push({ tone: "warn", text: `${filename} isn't used as a Foundry module: ${result.errors.join(" ")}` });
      }
    }
  }
  revalidatePath("/", "layout");
  return Response.json({ ok: true, count: files.length, notes });
}
