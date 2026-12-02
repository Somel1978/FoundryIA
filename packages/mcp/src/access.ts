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
  type CodeChannel,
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
 * published releases — the same as any visitor. "all": every project, public
 * code upload and draft release. "dev": all of that plus private dev code.
 */
export class Access {
  constructor(readonly scope: ApiTokenScope) {}

  get all(): boolean {
    return this.scope === "all" || this.scope === "dev";
  }

  get dev(): boolean {
    return this.scope === "dev";
  }

  /** Normal projects this token may read (shared packages are listed separately). */
  projects(): Project[] {
    const db = getDb();
    const where = this.all
      ? eq(projects.kind, "project")
      : and(eq(projects.kind, "project"), eq(projects.visibility, "public"));
    return db.select().from(projects).where(where).orderBy(asc(projects.name)).all();
  }

  /** Private shared dev packages: dev access only. */
  sharedPackages(): Project[] {
    if (!this.dev) return [];
    return getDb().select().from(projects).where(eq(projects.kind, "shared")).orderBy(asc(projects.name)).all();
  }

  /** The shared package whose original location contains an absolute link target. */
  sharedPackageFor(target: string): { pkg: Project; rest: string } | null {
    for (const pkg of this.sharedPackages()) {
      const origin = pkg.originPath?.replace(/\/+$/, "");
      if (origin && (target === origin || target.startsWith(`${origin}/`))) {
        return { pkg, rest: target.slice(origin.length).replace(/^\/+/, "") };
      }
    }
    return null;
  }

  /** Finds a project by slug (or id). */
  project(ref: string): Project {
    const project = getDb()
      .select()
      .from(projects)
      .where(or(eq(projects.slug, ref), eq(projects.id, ref)))
      .get();
    if (!project || (!this.all && project.visibility !== "public") || (project.kind === "shared" && !this.dev)) {
      throw new NotFound(`No project "${ref}". Use list_projects to see the available slugs.`);
    }
    return project;
  }

  /**
   * The snapshot to read: the live public (or, with code "dev", live dev)
   * upload, or a specific snapshot id the token may see.
   */
  snapshotId(project: Project, snapshot?: string, code: CodeChannel = "public"): string {
    if (project.kind === "shared") code = "dev"; // shared packages only have dev code
    if (code === "dev" && !this.dev) {
      throw new NotFound('Private dev code needs access level "All projects + dev code".');
    }
    if (!snapshot) {
      const live = code === "dev" ? project.devSnapshotId : project.currentSnapshotId;
      if (!live) {
        throw new NotFound(`Project "${project.slug}" has no ${code === "dev" ? "private dev" : "public"} code uploaded yet.`);
      }
      return live;
    }
    if (snapshot === project.currentSnapshotId) return snapshot;
    if (!this.all) throw new NotFound("Only the live code is available with this token.");
    const row = getDb()
      .select({ id: snapshots.id, channel: snapshots.channel })
      .from(snapshots)
      .where(and(eq(snapshots.id, snapshot), eq(snapshots.projectId, project.id)))
      .get();
    // Dev uploads are invisible (not merely forbidden) without dev access.
    if (!row || (row.channel === "dev" && !this.dev)) throw new NotFound(`No snapshot "${snapshot}" in "${project.slug}".`);
    return row.id;
  }

  snapshots(project: Project): Snapshot[] {
    if (!this.all) {
      return project.currentSnapshotId
        ? getDb().select().from(snapshots).where(eq(snapshots.id, project.currentSnapshotId)).all()
        : [];
    }
    const where = this.dev
      ? eq(snapshots.projectId, project.id)
      : and(eq(snapshots.projectId, project.id), eq(snapshots.channel, "public"));
    return getDb().select().from(snapshots).where(where).orderBy(desc(snapshots.createdAt)).all();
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
