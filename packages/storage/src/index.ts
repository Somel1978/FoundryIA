import { createReadStream, existsSync, statSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { unzipSync, zipSync, type Zippable } from "fflate";
import { dataDir } from "@foundry/env";
import { isBinary, isIgnoredPath } from "./files";
import { SYMLINK_ZIP_OPTIONS, zipSymlinkNames, type SnapshotLink } from "./links";
import { assertSafeId, normalizeRelativePath, resolveInside } from "./paths";

export { guessContentType, isBinary } from "./files";
export { isInternalTarget, resolveInternalTarget, zipSymlinkNames, type SnapshotLink } from "./links";
export { normalizeRelativePath, UnsafePathError } from "./paths";
export {
  FOUNDRY_ID_PATTERN,
  inspectFoundryModuleZip,
  repackFoundryModule,
  isNewerVersion,
  pickLiveRelease,
  type FoundryInspection,
  type FoundryModuleManifest,
} from "./foundry";
export { deleteMedia, mediaSize, mediaStream, readMedia, saveMedia, sniffMedia, type SniffedMedia } from "./media";
export { listZipEntries, readZipEntry, type ZipEntryInfo } from "./zip";

export const LIMITS = {
  maxFiles: 20_000,
  maxSnapshotBytes: 250 * 1024 * 1024,
  maxViewableFileBytes: 1024 * 1024,
};

export class StorageLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageLimitError";
  }
}

const snapshotsRoot = () => path.join(dataDir(), "snapshots");
const releasesRoot = () => path.join(dataDir(), "releases");

export function snapshotDir(snapshotId: string): string {
  return path.join(snapshotsRoot(), assertSafeId(snapshotId));
}

export interface InputFile {
  path: string;
  data: Uint8Array;
}

export interface WriteResult {
  fileCount: number;
  totalBytes: number;
}

/**
 * If every file sits under one top-level folder (typical for "Download ZIP"
 * archives, e.g. `my-repo-main/...`), drop that folder.
 */
function commonRoot(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const first = paths[0]!.split("/");
  if (first.length < 2) return null;
  const root = first[0]!;
  return paths.every((p) => p.startsWith(root + "/")) ? root : null;
}

const linksFile = (snapshotId: string) => `${snapshotDir(snapshotId)}.links.json`;

/** The symbolic links recorded for a snapshot (path → target), sorted by path. */
export async function readSnapshotLinks(snapshotId: string): Promise<SnapshotLink[]> {
  const file = linksFile(snapshotId);
  if (!existsSync(file)) return [];
  const data = JSON.parse(await readFile(file, "utf8")) as Record<string, string>;
  return Object.entries(data)
    .map(([p, target]) => ({ path: p, target }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** Writes a full source tree into a (new) snapshot directory. */
export async function writeSnapshot(
  snapshotId: string,
  input: InputFile[],
  inputLinks: SnapshotLink[] = [],
): Promise<WriteResult> {
  let files = input
    .map((f) => ({ ...f, path: normalizeRelativePath(f.path) }))
    .filter((f) => f.path !== "" && !isIgnoredPath(f.path));
  let links = inputLinks
    .map((l) => ({ path: normalizeRelativePath(l.path), target: l.target.slice(0, 4096) }))
    .filter((l) => l.path !== "" && !isIgnoredPath(l.path));
  const root = commonRoot([...files, ...links].map((x) => x.path));
  if (root) {
    files = files.map((f) => ({ ...f, path: f.path.slice(root.length + 1) }));
    links = links.map((l) => ({ ...l, path: l.path.slice(root.length + 1) }));
  }
  if (files.length > LIMITS.maxFiles) {
    throw new StorageLimitError(`Too many files (${files.length} > ${LIMITS.maxFiles})`);
  }
  const totalBytes = files.reduce((sum, f) => sum + f.data.byteLength, 0);
  if (totalBytes > LIMITS.maxSnapshotBytes) {
    throw new StorageLimitError("Upload exceeds the maximum snapshot size");
  }

  const dir = snapshotDir(snapshotId);
  await mkdir(dir, { recursive: true });
  for (const file of files) {
    const target = resolveInside(dir, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.data);
  }
  if (links.length > 0) {
    // Record links (never create them); make their folders so listings show them.
    for (const link of links) await mkdir(path.dirname(resolveInside(dir, link.path)), { recursive: true });
    await writeFile(linksFile(snapshotId), JSON.stringify(Object.fromEntries(links.map((l) => [l.path, l.target])), null, 1));
  }
  return { fileCount: files.length, totalBytes };
}

/** Extracts a zip archive into a snapshot. */
export async function writeSnapshotFromZip(snapshotId: string, zip: Uint8Array): Promise<WriteResult> {
  let entryCount = 0;
  let declaredBytes = 0;
  const entries = unzipSync(zip, {
    filter: (entry) => {
      // Guard against zip bombs before inflating.
      entryCount++;
      declaredBytes += entry.originalSize;
      if (entryCount > LIMITS.maxFiles * 2 || declaredBytes > LIMITS.maxSnapshotBytes * 2) {
        throw new StorageLimitError("Archive is too large");
      }
      return !entry.name.endsWith("/");
    },
  });
  const linkNames = zipSymlinkNames(zip);
  const decoder = new TextDecoder();
  const files: InputFile[] = [];
  const links: SnapshotLink[] = [];
  for (const [p, data] of Object.entries(entries)) {
    if (linkNames.has(p)) links.push({ path: p, target: decoder.decode(data) });
    else files.push({ path: p, data });
  }
  return writeSnapshot(snapshotId, files, links);
}

/** Creates a new snapshot as a copy of another one with some files replaced. */
export async function deriveSnapshot(
  fromSnapshotId: string,
  toSnapshotId: string,
  changes: InputFile[],
): Promise<WriteResult> {
  const from = snapshotDir(fromSnapshotId);
  const to = snapshotDir(toSnapshotId);
  if (existsSync(from)) await cp(from, to, { recursive: true });
  else await mkdir(to, { recursive: true });
  if (existsSync(linksFile(fromSnapshotId))) await cp(linksFile(fromSnapshotId), linksFile(toSnapshotId));
  for (const change of changes) {
    const target = resolveInside(to, change.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, change.data);
  }
  return snapshotStats(toSnapshotId);
}

async function walk(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  const dir = rel ? path.join(root, rel) : root;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walk(root, childRel)));
    else if (entry.isFile()) out.push(childRel);
  }
  return out;
}

export async function listAllFiles(snapshotId: string): Promise<string[]> {
  const root = snapshotDir(snapshotId);
  if (!existsSync(root)) return [];
  return (await walk(root)).sort();
}

export async function snapshotStats(snapshotId: string): Promise<WriteResult> {
  const root = snapshotDir(snapshotId);
  const files = await listAllFiles(snapshotId);
  let totalBytes = 0;
  for (const f of files) totalBytes += (await stat(path.join(root, f))).size;
  return { fileCount: files.length, totalBytes };
}

export interface TreeEntry {
  name: string;
  path: string;
  type: "file" | "dir" | "link";
  size: number;
  /** Link target, for type "link". */
  target?: string;
}

export type PathInfo =
  | { type: "dir"; path: string; entries: TreeEntry[] }
  | { type: "file"; path: string; size: number }
  | { type: "link"; path: string; target: string }
  | null;

/** Describes what lives at `relPath` within a snapshot. */
export async function statPath(snapshotId: string, relPath: string): Promise<PathInfo> {
  const root = snapshotDir(snapshotId);
  const clean = normalizeRelativePath(relPath);
  const full = resolveInside(root, clean);
  const links = await readSnapshotLinks(snapshotId);
  const link = links.find((l) => l.path === clean);
  if (link) return { type: "link", path: clean, target: link.target };
  if (!existsSync(full)) return null;
  const s = await stat(full);
  if (s.isFile()) return { type: "file", path: clean, size: s.size };
  if (!s.isDirectory()) return null;

  const entries: TreeEntry[] = [];
  for (const entry of await readdir(full, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isFile()) continue;
    const childPath = clean ? `${clean}/${entry.name}` : entry.name;
    const size = entry.isFile() ? (await stat(path.join(full, entry.name))).size : 0;
    entries.push({ name: entry.name, path: childPath, type: entry.isDirectory() ? "dir" : "file", size });
  }
  const prefix = clean ? `${clean}/` : "";
  for (const l of links) {
    if (l.path.startsWith(prefix) && !l.path.slice(prefix.length).includes("/")) {
      entries.push({ name: l.path.slice(prefix.length), path: l.path, type: "link", size: 0, target: l.target });
    }
  }
  const order = { dir: 0, link: 1, file: 2 } as const;
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : order[a.type] - order[b.type]));
  return { type: "dir", path: clean, entries };
}

export interface FileContent {
  path: string;
  size: number;
  binary: boolean;
  tooLarge: boolean;
  /** UTF-8 text; empty when binary or too large to display. */
  text: string;
}

export async function readSnapshotFile(snapshotId: string, relPath: string): Promise<FileContent | null> {
  const info = await statPath(snapshotId, relPath);
  if (!info || info.type !== "file") return null;
  const full = resolveInside(snapshotDir(snapshotId), info.path);
  if (info.size > LIMITS.maxViewableFileBytes) {
    return { path: info.path, size: info.size, binary: false, tooLarge: true, text: "" };
  }
  const data = await readFile(full);
  const binary = isBinary(data);
  return { path: info.path, size: info.size, binary, tooLarge: false, text: binary ? "" : data.toString("utf8") };
}

export async function readSnapshotFileRaw(snapshotId: string, relPath: string): Promise<Buffer | null> {
  const info = await statPath(snapshotId, relPath);
  if (!info || info.type !== "file") return null;
  return readFile(resolveInside(snapshotDir(snapshotId), info.path));
}

/** Bundles a snapshot into a zip, nested under `rootFolder/`. */
export async function zipSnapshot(snapshotId: string, rootFolder: string): Promise<Uint8Array> {
  const root = snapshotDir(snapshotId);
  const tree: Zippable = {};
  for (const rel of await listAllFiles(snapshotId)) {
    tree[`${rootFolder}/${rel}`] = new Uint8Array(await readFile(path.join(root, rel)));
  }
  // Links come back as real symbolic links when unpacked on Unix.
  for (const link of await readSnapshotLinks(snapshotId)) {
    tree[`${rootFolder}/${link.path}`] = [new TextEncoder().encode(link.target), SYMLINK_ZIP_OPTIONS];
  }
  return zipSync(tree, { level: 6 });
}

export async function deleteSnapshot(snapshotId: string): Promise<void> {
  await rm(linksFile(snapshotId), { force: true });
  await rm(snapshotDir(snapshotId), { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Release assets
// ---------------------------------------------------------------------------

function releaseAssetPath(assetId: string): string {
  return path.join(releasesRoot(), assertSafeId(assetId));
}

export async function saveReleaseAsset(assetId: string, data: Uint8Array): Promise<void> {
  await mkdir(releasesRoot(), { recursive: true });
  await writeFile(releaseAssetPath(assetId), data);
}

export function releaseAssetWebStream(assetId: string): ReadableStream<Uint8Array> | null {
  const p = releaseAssetPath(assetId);
  if (!existsSync(p)) return null;
  return Readable.toWeb(createReadStream(p)) as ReadableStream<Uint8Array>;
}

export async function readReleaseAsset(assetId: string): Promise<Uint8Array | null> {
  const p = releaseAssetPath(assetId);
  if (!existsSync(p)) return null;
  return new Uint8Array(await readFile(p));
}

/** Repacked Foundry module zip derived from a release asset (see repackFoundryModule). */
function releasePackagePath(assetId: string): string {
  return `${releaseAssetPath(assetId)}.module.zip`;
}

export async function saveReleasePackage(assetId: string, data: Uint8Array): Promise<void> {
  await mkdir(releasesRoot(), { recursive: true });
  await writeFile(releasePackagePath(assetId), data);
}

export function releasePackageFile(assetId: string): { size: number; stream: ReadableStream<Uint8Array> } | null {
  const p = releasePackagePath(assetId);
  if (!existsSync(p)) return null;
  return { size: statSync(p).size, stream: Readable.toWeb(createReadStream(p)) as ReadableStream<Uint8Array> };
}

export async function deleteReleasePackage(assetId: string): Promise<void> {
  await rm(releasePackagePath(assetId), { force: true });
}

export async function deleteReleaseAsset(assetId: string): Promise<void> {
  await rm(releasePackagePath(assetId), { force: true });
  await rm(releaseAssetPath(assetId), { force: true });
}
