import { relations, sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const createdAt = () =>
  integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

export const VISIBILITY = ["public", "private"] as const;
export type Visibility = (typeof VISIBILITY)[number];

export const ISSUE_STATUS = ["open", "accepted", "rejected", "closed"] as const;
export type IssueStatus = (typeof ISSUE_STATUS)[number];

/** "public": the code shown on the site. "dev": private development code (harnesses, tooling), never public. */
export const CODE_CHANNEL = ["public", "dev"] as const;
export type CodeChannel = (typeof CODE_CHANNEL)[number];

/** "project": a normal project. "shared": a private shared dev package (no public page, dev code only). */
export const PROJECT_KIND = ["project", "shared"] as const;
export type ProjectKind = (typeof PROJECT_KIND)[number];

export const MEDIA_KIND = ["image", "video", "embed"] as const;
export type MediaKind = (typeof MEDIA_KIND)[number];

export const FIX_STATUS = ["pending", "applied", "rejected"] as const;
export type FixStatus = (typeof FIX_STATUS)[number];

export const projects = sqliteTable("projects", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  visibility: text("visibility", { enum: VISIBILITY }).notNull().default("private"),
  /** Whether visitors can open issues / propose fixes on a public project. */
  acceptSuggestions: integer("accept_suggestions", { mode: "boolean" }).notNull().default(true),
  currentSnapshotId: text("current_snapshot_id"),
  /** Live private dev-code snapshot (channel "dev"); never shown on the public site. */
  devSnapshotId: text("dev_snapshot_id"),
  kind: text("kind", { enum: PROJECT_KIND }).notNull().default("project"),
  /**
   * Shared packages: the absolute path the package lived at where it was
   * built (e.g. /home/claude/ref-pantheons-backup). Links in dev code that
   * point under it resolve to this package.
   */
  originPath: text("origin_path"),
  /** Image shown as the project's card thumbnail / cover (a project_media id). */
  thumbnailMediaId: text("thumbnail_media_id"),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/** An immutable upload of a project's source tree. */
export const snapshots = sqliteTable(
  "snapshots",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    message: text("message").notNull().default(""),
    channel: text("channel", { enum: CODE_CHANNEL }).notNull().default("public"),
    fileCount: integer("file_count").notNull().default(0),
    totalBytes: integer("total_bytes").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("snapshots_project_idx").on(t.projectId)],
);

export const releases = sqliteTable(
  "releases",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    title: text("title").notNull(),
    notes: text("notes").notNull().default(""),
    published: integer("published", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    /** The release_assets row holding the Foundry VTT module zip, if any. */
    packageAssetId: text("package_asset_id"),
    /** module.json exactly as found at the root of that zip. */
    packageManifest: text("package_manifest"),
    /** Copied from module.json for lookups and update-order checks. */
    packageId: text("package_id"),
    packageVersion: text("package_version"),
    /**
     * Folder inside the zip that holds module.json ("" = zip root). When set,
     * Foundry is served a repacked zip of just that folder.
     */
    packageRoot: text("package_root"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("releases_project_tag_idx").on(t.projectId, t.tag)],
);

export const releaseAssets = sqliteTable(
  "release_assets",
  {
    id: id(),
    releaseId: text("release_id")
      .notNull()
      .references(() => releases.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull().default("application/octet-stream"),
    size: integer("size").notNull(),
    downloadCount: integer("download_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("release_assets_release_idx").on(t.releaseId)],
);

/** Images, videos and embedded (YouTube/Vimeo) videos shown on a project's page. */
export const projectMedia = sqliteTable(
  "project_media",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: MEDIA_KIND }).notNull(),
    /** Original file name (uploads only). */
    filename: text("filename").notNull().default(""),
    contentType: text("content_type").notNull().default(""),
    size: integer("size").notNull().default(0),
    /** Embed URL (kind = "embed" only). */
    url: text("url").notNull().default(""),
    caption: text("caption").notNull().default(""),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("project_media_project_idx").on(t.projectId)],
);

/** Issues suggested by visitors. */
export const issues = sqliteTable(
  "issues",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    authorName: text("author_name").notNull(),
    authorEmail: text("author_email"),
    status: text("status", { enum: ISSUE_STATUS }).notNull().default("open"),
    /** Only issues approved by the admin are listed publicly. */
    isPublic: integer("is_public", { mode: "boolean" }).notNull().default(false),
    adminNote: text("admin_note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("issues_project_idx").on(t.projectId),
    uniqueIndex("issues_project_number_idx").on(t.projectId, t.number),
  ],
);

/** A proposed change to a single file, based on a specific snapshot. */
export const fixSuggestions = sqliteTable(
  "fix_suggestions",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    baseSnapshotId: text("base_snapshot_id")
      .notNull()
      .references(() => snapshots.id, { onDelete: "cascade" }),
    issueId: text("issue_id").references(() => issues.id, { onDelete: "set null" }),
    filePath: text("file_path").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    proposedContent: text("proposed_content").notNull(),
    diff: text("diff").notNull(),
    authorName: text("author_name").notNull(),
    authorEmail: text("author_email"),
    status: text("status", { enum: FIX_STATUS }).notNull().default("pending"),
    appliedSnapshotId: text("applied_snapshot_id"),
    adminNote: text("admin_note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("fix_suggestions_project_idx").on(t.projectId)],
);

/**
 * "public": what visitors see. "all": also private projects, older uploads and
 * drafts. "dev": everything in "all" plus private dev code.
 */
export const API_TOKEN_SCOPE = ["public", "all", "dev"] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPE)[number];

/**
 * Access tokens for the MCP endpoint (AI agents). Only a SHA-256 hash of the
 * token is stored; the token itself is shown once when created.
 */
export const apiTokens = sqliteTable("api_tokens", {
  id: id(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  /** First characters of the token, to recognise it in the list. */
  tokenPrefix: text("token_prefix").notNull(),
  /** See API_TOKEN_SCOPE. */
  scope: text("scope", { enum: API_TOKEN_SCOPE }).notNull().default("public"),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

/** Simple key/value site settings changed from the admin. */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const OAUTH_CLIENT_KIND = ["dcr", "cimd"] as const;

/**
 * OAuth clients (e.g. Claude connectors). "dcr": registered via Dynamic
 * Client Registration (id is random). "cimd": id is the URL of the client's
 * published metadata document.
 */
export const oauthClients = sqliteTable("oauth_clients", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: OAUTH_CLIENT_KIND }).notNull(),
  name: text("name").notNull(),
  /** JSON array of allowed redirect URIs. */
  redirectUris: text("redirect_uris").notNull(),
  /** When the metadata document was last fetched (cimd). */
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

/** A connection the admin approved: one client, one scope. Revoking it ends its tokens. */
export const oauthGrants = sqliteTable("oauth_grants", {
  id: id(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.id, { onDelete: "cascade" }),
  clientName: text("client_name").notNull(),
  redirectHost: text("redirect_host").notNull(),
  scope: text("scope", { enum: API_TOKEN_SCOPE }).notNull(),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

/** One-time authorization codes (stored hashed, short-lived). */
export const oauthCodes = sqliteTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  grantId: text("grant_id")
    .notNull()
    .references(() => oauthGrants.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  resource: text("resource").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

export const OAUTH_TOKEN_KIND = ["access", "refresh"] as const;

/** Access and refresh tokens (stored hashed). */
export const oauthTokens = sqliteTable(
  "oauth_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    grantId: text("grant_id")
      .notNull()
      .references(() => oauthGrants.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: OAUTH_TOKEN_KIND }).notNull(),
    resource: text("resource").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("oauth_tokens_grant_idx").on(t.grantId)],
);

export const projectsRelations = relations(projects, ({ many }) => ({
  snapshots: many(snapshots),
  media: many(projectMedia),
  releases: many(releases),
  issues: many(issues),
  fixSuggestions: many(fixSuggestions),
}));

export const snapshotsRelations = relations(snapshots, ({ one }) => ({
  project: one(projects, { fields: [snapshots.projectId], references: [projects.id] }),
}));

export const projectMediaRelations = relations(projectMedia, ({ one }) => ({
  project: one(projects, { fields: [projectMedia.projectId], references: [projects.id] }),
}));

export const releasesRelations = relations(releases, ({ one, many }) => ({
  project: one(projects, { fields: [releases.projectId], references: [projects.id] }),
  assets: many(releaseAssets),
}));

export const releaseAssetsRelations = relations(releaseAssets, ({ one }) => ({
  release: one(releases, { fields: [releaseAssets.releaseId], references: [releases.id] }),
}));

export const issuesRelations = relations(issues, ({ one }) => ({
  project: one(projects, { fields: [issues.projectId], references: [projects.id] }),
}));

export const fixSuggestionsRelations = relations(fixSuggestions, ({ one }) => ({
  project: one(projects, { fields: [fixSuggestions.projectId], references: [projects.id] }),
  issue: one(issues, { fields: [fixSuggestions.issueId], references: [issues.id] }),
}));

export type Project = typeof projects.$inferSelect;
export type Snapshot = typeof snapshots.$inferSelect;
export type Release = typeof releases.$inferSelect;
export type ReleaseAsset = typeof releaseAssets.$inferSelect;
export type ProjectMedia = typeof projectMedia.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type OAuthClient = typeof oauthClients.$inferSelect;
export type OAuthGrant = typeof oauthGrants.$inferSelect;
export type Issue = typeof issues.$inferSelect;
export type FixSuggestion = typeof fixSuggestions.$inferSelect;
