import {
  and,
  asc,
  desc,
  eq,
  getDb,
  isNotNull,
  or,
  projectMedia,
  projects,
  releaseAssets,
  releases,
  snapshots,
  type ApiTokenScope,
  type Project,
  type Release,
  type ReleaseAsset,
  type Snapshot,
} from "@foundry/db";
import { pickLiveRelease } from "@foundry/storage";

/** Thrown for anything the caller may not see; reported as "not found" so nothing leaks. */
export class NotFound extends Error {}

/**
 * What a token may read. "public": public projects, their live code and
 * published releases — the same as any visitor. "all": every project,
 * snapshot and draft release.
 */
export class Access {
  constructor(readonly scope: ApiTokenScope) {}

  get all(): boolean {
    return this.scope === "all";
  }

  projects(): Project[] {
    const db = getDb();
    const query = db.select().from(projects).orderBy(asc(projects.name));
    return (this.all ? query : query.where(eq(projects.visibility, "public"))).all();
  }

  /** Finds a project by slug (or id). */
  project(ref: string): Project {
    const project = getDb()
      .select()
      .from(projects)
      .where(or(eq(projects.slug, ref), eq(projects.id, ref)))
      .get();
    if (!project || (!this.all && project.visibility !== "public")) {
      throw new NotFound(`No project "${ref}". Use list_projects to see the available slugs.`);
    }
    return project;
  }

  /** The snapshot to read: the live one, or (scope "all") any snapshot of the project. */
  snapshotId(project: Project, snapshot?: string): string {
    if (!snapshot || snapshot === project.currentSnapshotId) {
      if (!project.currentSnapshotId) throw new NotFound(`Project "${project.slug}" has no code uploaded yet.`);
      return project.currentSnapshotId;
    }
    if (!this.all) throw new NotFound("Only the live code is available with this token.");
    const row = getDb()
      .select({ id: snapshots.id })
      .from(snapshots)
      .where(and(eq(snapshots.id, snapshot), eq(snapshots.projectId, project.id)))
      .get();
    if (!row) throw new NotFound(`No snapshot "${snapshot}" in "${project.slug}".`);
    return row.id;
  }

  snapshots(project: Project): Snapshot[] {
    if (!this.all) {
      return project.currentSnapshotId
        ? getDb().select().from(snapshots).where(eq(snapshots.id, project.currentSnapshotId)).all()
        : [];
    }
    return getDb().select().from(snapshots).where(eq(snapshots.projectId, project.id)).orderBy(desc(snapshots.createdAt)).all();
  }

  releases(project: Project): (Release & { assets: ReleaseAsset[] })[] {
    return getDb()
      .query.releases.findMany({
        where: this.all
          ? eq(releases.projectId, project.id)
          : and(eq(releases.projectId, project.id), eq(releases.published, true)),
        orderBy: desc(releases.createdAt),
        with: { assets: true },
      })
      .sync();
  }

  release(project: Project, tag: string): Release {
    const release = getDb()
      .select()
      .from(releases)
      .where(and(eq(releases.projectId, project.id), eq(releases.tag, tag)))
      .get();
    if (!release || (!this.all && !release.published)) {
      throw new NotFound(`No release "${tag}" in "${project.slug}". get_project lists the releases.`);
    }
    return release;
  }

  /** A release file by file name or id. */
  asset(release: Release, file: string): ReleaseAsset {
    const asset = getDb()
      .select()
      .from(releaseAssets)
      .where(and(eq(releaseAssets.releaseId, release.id), or(eq(releaseAssets.filename, file), eq(releaseAssets.id, file))))
      .get();
    if (!asset) throw new NotFound(`No file "${file}" in release ${release.tag}.`);
    return asset;
  }

  media(project: Project) {
    return getDb()
      .select()
      .from(projectMedia)
      .where(eq(projectMedia.projectId, project.id))
      .orderBy(asc(projectMedia.position), asc(projectMedia.createdAt))
      .all();
  }

  mediaItem(project: Project, mediaId: string) {
    const item = this.media(project).find((m) => m.id === mediaId);
    if (!item) throw new NotFound(`No media "${mediaId}" in "${project.slug}". get_project lists the media ids.`);
    return item;
  }

  /** The Foundry module release served to installs (published releases only, like the site). */
  liveFoundryRelease(project: Project): Release | undefined {
    return pickLiveRelease(
      getDb()
        .select()
        .from(releases)
        .where(and(eq(releases.projectId, project.id), eq(releases.published, true), isNotNull(releases.packageAssetId)))
        .all(),
    );
  }
}
