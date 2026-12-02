import "server-only";
import { execFile, spawn } from "node:child_process";
import { mkdir, readdir, rename, rm, stat, statfs, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  count,
  eq,
  fixSuggestions,
  getDb,
  issues,
  projectMedia,
  projects,
  releaseAssets,
  releases,
  snapshots,
  sql,
} from "@foundry/db";
import { dataDir, monorepoRoot } from "@foundry/env";

/**
 * Full-site backups: one .tar.gz holding `data/` (a consistent copy of the database plus every
 * code upload, release file and media file), `backup.json` (what's inside) and `RESTORE.txt`.
 * Same layout as the backups `pnpm update-server` makes, so both restore the same way.
 */

/** File names the admin may download or delete. */
export const BACKUP_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/;
const DB_FILES = new Set(["foundry.db", "foundry.db-wal", "foundry.db-shm", "foundry.db-journal"]);

export function backupsDir(): string {
  return process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.join(monorepoRoot(), "data-backups");
}

export type BackupKind = "full" | "update" | "other";
export type BackupFile = { name: string; size: number; createdAt: Date; kind: BackupKind };

export async function listBackups(): Promise<BackupFile[]> {
  let names: string[];
  try {
    names = await readdir(backupsDir());
  } catch {
    return [];
  }
  const files = await Promise.all(
    names
      .filter((n) => BACKUP_NAME.test(n))
      .map(async (name): Promise<BackupFile | null> => {
        const s = await stat(path.join(backupsDir(), name)).catch(() => null);
        if (!s?.isFile()) return null;
        const kind: BackupKind = name.startsWith("site-") ? "full" : name.startsWith("data-") ? "update" : "other";
        return { name, size: s.size, createdAt: s.mtime, kind };
      }),
  );
  return files.filter((f): f is BackupFile => f !== null).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** Absolute path of a backup, or null for names that aren't backups. */
export function backupPath(name: string): string | null {
  return BACKUP_NAME.test(name) ? path.join(backupsDir(), name) : null;
}

export async function deleteBackupFile(name: string): Promise<void> {
  const file = backupPath(name);
  if (file) await rm(file, { force: true });
}

/** What a backup made now would contain. */
export function backupContents() {
  const db = getDb();
  const c = (q: { get(): { n: number } | undefined }) => q.get()?.n ?? 0;
  const total = () => ({ n: count() });
  return {
    projects: c(db.select(total()).from(projects).where(eq(projects.kind, "project"))),
    sharedPackages: c(db.select(total()).from(projects).where(eq(projects.kind, "shared"))),
    codeUploads: c(db.select(total()).from(snapshots)),
    releases: c(db.select(total()).from(releases)),
    releaseFiles: c(db.select(total()).from(releaseAssets)),
    media: c(db.select(total()).from(projectMedia)),
    issues: c(db.select(total()).from(issues)),
    fixSuggestions: c(db.select(total()).from(fixSuggestions)),
  };
}

/** Total size of the data folder and the free space where backups are written. */
export async function diskUsage(): Promise<{ dataBytes: number; freeBytes: number | null }> {
  const walk = async (dir: string): Promise<number> => {
    let total = 0;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) total += await walk(p);
      else if (entry.isFile()) total += (await stat(p).catch(() => null))?.size ?? 0;
    }
    return total;
  };
  const dir = backupsDir();
  await mkdir(dir, { recursive: true });
  const fs = await statfs(dir).catch(() => null);
  return { dataBytes: await walk(dataDir()), freeBytes: fs ? fs.bavail * fs.bsize : null };
}

// --- Creating a backup (in the background: big sites take longer than a request may) ---------

type Job = { running: boolean; startedAt: Date; name: string; error?: string };
const state = globalThis as unknown as { __vttBackupJob?: Job };

export function backupJob(): Job | undefined {
  return state.__vttBackupJob;
}

/** Starts a backup unless one is already running. Returns the file name it will have. */
export function startBackup(): string {
  if (state.__vttBackupJob?.running) throw new Error("A backup is already being created.");
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const job: Job = { running: true, startedAt: now, name: `site-${stamp}.tar.gz` };
  state.__vttBackupJob = job;
  createBackup(job.name).then(
    () => (job.running = false),
    (err: unknown) => {
      job.running = false;
      job.error = err instanceof Error ? err.message : String(err);
      console.error("Backup failed:", err);
    },
  );
  return job.name;
}

/** Creates `<backups>/<name>` and resolves when it's complete. */
export async function createBackup(name: string): Promise<void> {
  const dir = backupsDir();
  await mkdir(dir, { recursive: true });
  // Leftovers from a backup interrupted by a restart.
  for (const n of await readdir(dir)) {
    if (n.startsWith(".staging-") || n.endsWith(".partial")) await rm(path.join(dir, n), { recursive: true, force: true });
  }
  const staging = path.join(dir, `.staging-${name.replace(/\.tar\.gz$/, "")}`);
  const partial = path.join(dir, `.${name}.partial`);
  const stagedData = path.join(staging, "data");
  try {
    await mkdir(stagedData, { recursive: true });
    // A consistent copy of the database, even while the site is writing to it.
    getDb().run(sql`VACUUM INTO ${path.join(stagedData, "foundry.db")}`);
    // Everything else in the data folder goes in as is (tar follows these links).
    const data = dataDir();
    for (const entry of await readdir(data)) {
      const full = path.join(data, entry);
      if (DB_FILES.has(entry) || full === dir || dir.startsWith(`${full}${path.sep}`)) continue;
      await symlink(full, path.join(stagedData, entry));
    }
    const contents = backupContents();
    const list = getDb()
      .select({ slug: projects.slug, name: projects.name, kind: projects.kind, visibility: projects.visibility })
      .from(projects)
      .all();
    const createdAt = new Date().toISOString();
    await writeFile(
      path.join(staging, "backup.json"),
      `${JSON.stringify(
        {
          app: "Modules for Virtual Tabletops",
          createdAt,
          commit: await gitCommit(),
          contents,
          projects: list,
          notIncluded: [".env (admin password and session secret): keep your own copy"],
        },
        null,
        2,
      )}\n`,
    );
    await writeFile(path.join(staging, "RESTORE.txt"), restoreText(name, createdAt));
    await tar(["-czhf", partial, "-C", staging, "backup.json", "RESTORE.txt", "data"]);
    await rename(partial, path.join(dir, name));
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(partial, { force: true });
  }
}

function tar(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("tar", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)));
    child.on("error", (err) => reject(new Error(`Couldn't run tar: ${err.message}`)));
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`tar failed (exit ${code}): ${stderr.trim() || "no details"}`)),
    );
  });
}

function gitCommit(): Promise<string | null> {
  return new Promise((resolve) =>
    execFile("git", ["rev-parse", "--short", "HEAD"], { cwd: monorepoRoot(), timeout: 5000 }, (err, out) =>
      resolve(err ? null : out.trim() || null),
    ),
  );
}

function restoreText(name: string, createdAt: string): string {
  return `Modules for Virtual Tabletops: full site backup
Created ${createdAt}

data/        the database (foundry.db), code uploads (snapshots/), release files (releases/)
             and media (media/): everything the site stores
backup.json  what's inside: counts and the list of projects

Not included: .env (admin password and session secret). Keep your own copy of it.

To restore, on the server, from the project folder:

  pnpm pm2:stop
  mv data data-before-restore-$(date +%Y%m%d-%H%M%S)     # keep the current data, just in case
  tar -xzf /path/to/${name} data
  pnpm exec pm2 start vtt-modules

If DATA_DIR in .env points somewhere else, put the contents of data/ there instead.
A backup from an older version of the site is upgraded automatically when it starts.
`;
}
