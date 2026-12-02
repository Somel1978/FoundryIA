import { stat, readFile } from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { ApiTokenScope } from "@foundry/db";
import {
  isBinary,
  isInternalTarget,
  listAllFiles,
  readSnapshotLinks,
  resolveInternalTarget,
  listZipEntries,
  readMedia,
  readReleaseAsset,
  readZipEntry,
  snapshotDir,
  statPath,
  UnsafePathError,
} from "@foundry/storage";
import { Access, NotFound } from "./access";
import { buildDevSetup } from "./dev-setup";
import { DEV_GUIDE } from "./dev-guide";
import { errorResult, formatBytes, json, LIMITS, numberedLines, text } from "./format";

export interface FoundryMcpOptions {
  /** What the caller's token may read. */
  scope: ApiTokenScope;
  /** Public origin of the site (e.g. https://code.example.com) for links in results. */
  origin: string;
  /** Short-lived download URL for a code upload as a .zip (links kept); enables get_dev_download. */
  downloadUrl?: (snapshotId: string, folderName: string) => string;
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const INSTRUCTIONS = `Modules for Virtual Tabletops hosts code projects (many are Foundry VTT modules) with their source code, releases and media.
Start with list_projects, then get_project for a project's snapshots, releases, release files and media.
Browse code with list_files and read it with read_file (line-numbered; page with start_line/end_line).
Projects may also have private dev code (harnesses, tooling): pass code: "dev" to list_files, read_file and search_code when your access allows it.
Find code with search_code. Release uploads: list_zip_contents and read_release_file read inside zips. view_image shows gallery images.
With dev access there are also private shared dev packages (list_shared_packages), used by several projects' harnesses.
Symbolic links are listed as "path → target"; read_file follows them when they point inside the code or into a shared package.
Before you create or upload dev code, read dev_guide. To run a project's dev code elsewhere, use get_dev_download.
Everything is read-only.`;

/** Turns expected failures into tool errors the model can act on. */
async function run<T>(fn: () => Promise<T> | T) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NotFound || err instanceof UnsafePathError || err instanceof RangeError) {
      return errorResult(err.message);
    }
    throw err;
  }
}

const projectArg = z.string().min(1).max(200).describe("Project slug from list_projects (e.g. \"stream-dock\").");
const codeArg = z
  .enum(["public", "dev"])
  .optional()
  .describe('Which code: "public" (default, what the site shows) or "dev" (private development code; needs dev access).');
const snapshotArg = z
  .string()
  .max(64)
  .optional()
  .describe("Snapshot id from get_project. Omit for the live code.");
const lineArgs = {
  start_line: z.number().int().min(1).optional().describe("First line to return (1-based). Default 1."),
  end_line: z.number().int().min(1).optional().describe(`Last line to return. At most ${LIMITS.maxLines} lines per call.`),
};

function decodeText(bytes: Uint8Array, label: string): string {
  if (isBinary(bytes)) throw new RangeError(`${label} is a binary file (${formatBytes(bytes.byteLength)}); it can't be shown as text.`);
  return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
}

/** "*.ts" / "src/**\/*.json" → RegExp matched against the file path (or the name when the glob has no "/"). */
function globToRegExp(glob: string): RegExp {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0000")
    .replace(/\*\*/g, "\u0001")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0000/g, "(?:.*/)?")
    .replace(/\u0001/g, ".*");
  return new RegExp(`^${re}$`, "i");
}

export function createFoundryMcpServer({ scope, origin, downloadUrl }: FoundryMcpOptions): McpServer {
  const access = new Access(scope);
  const server = new McpServer({ name: "vtt-modules", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const projectUrl = (slug: string) => `${origin}/p/${slug}`;

  /** Where a symbolic link leads: inside the code, into a shared package, or outside (not stored). */
  const describeLink = (linkPath: string, target: string): string => {
    if (isInternalTarget(linkPath, target)) return `internal: ${resolveInternalTarget(linkPath, target)}`;
    const shared = access.sharedPackageFor(target);
    if (shared) return `shared package "${shared.pkg.slug}": ${shared.rest || "(package root)"}`;
    return "external, not stored here";
  };

  type Location = { slug: string; snapId: string; path: string; via: string };
  /**
   * Follows symbolic links anywhere along a path — the path itself or a folder above it — into the
   * same code or into a shared package. Stops at a link that leads outside (not stored here).
   */
  const follow = async (start: Location): Promise<{ loc: Location; external?: { path: string; target: string } }> => {
    let loc = { ...start, path: start.path.replace(/^\/+|\/+$/g, "") };
    for (let hop = 0; hop < 16; hop++) {
      const links = await readSnapshotLinks(loc.snapId);
      const link = links.find((l) => loc.path === l.path || loc.path.startsWith(`${l.path}/`));
      if (!link) return { loc };
      const rest = loc.path.slice(link.path.length).replace(/^\/+/, "");
      const via = loc.via || ` (via link ${link.path})`;
      if (isInternalTarget(link.path, link.target)) {
        loc = { ...loc, path: [resolveInternalTarget(link.path, link.target), rest].filter(Boolean).join("/"), via };
        continue;
      }
      const shared = access.sharedPackageFor(link.target);
      if (!shared) return { loc, external: link };
      loc = { slug: shared.pkg.slug, snapId: access.snapshotId(shared.pkg), path: [shared.rest, rest].filter(Boolean).join("/"), via };
    }
    throw new RangeError(`Too many symbolic links resolving "${start.path}" (a loop?).`);
  };
  const outside = (l: { path: string; target: string }) =>
    new NotFound(`${l.path} is a link to ${l.target}, outside this code and not stored here (e.g. a local Foundry install).`);

  /** Bytes of a zip given as a release file, or as a .zip that is part of the code. */
  const loadZip = async (
    p: ReturnType<typeof access.project>,
    a: { release?: string; file?: string; zip_path?: string; code?: "public" | "dev"; snapshot?: string },
  ): Promise<{ label: string; bytes: Uint8Array }> => {
    if (a.zip_path) {
      const { loc, external } = await follow({ slug: p.slug, snapId: access.snapshotId(p, a.snapshot, a.code), path: a.zip_path, via: "" });
      if (external) throw outside(external);
      const info = await statPath(loc.snapId, loc.path);
      if (!info || info.type !== "file") throw new NotFound(`No file "${a.zip_path}" in ${p.slug}. Use list_files.`);
      if (info.size > 200 * 1024 * 1024) throw new RangeError(`${info.path} is too large to open here.`);
      return { label: `${loc.slug}/${info.path}`, bytes: new Uint8Array(await readFile(path.join(snapshotDir(loc.snapId), info.path))) };
    }
    if (!a.release || !a.file) throw new RangeError("Pass release + file (a release upload) or zip_path (a .zip in the code).");
    const asset = access.asset(access.release(p, a.release), a.file);
    if (asset.size > 200 * 1024 * 1024) throw new RangeError(`${asset.filename} is too large to open here.`);
    const bytes = await readReleaseAsset(asset.id);
    if (!bytes) throw new NotFound(`${asset.filename} is missing on the server.`);
    return { label: `${asset.filename} (${a.release})`, bytes };
  };

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description: "Lists the projects this token can read, with their live code size, latest release and Foundry module.",
      annotations: READ_ONLY,
    },
    () =>
      run(() =>
        json(
          access.projects().map((p) => {
            const live = access.snapshots(p).find((s) => s.id === p.currentSnapshotId);
            const releases = access.releases(p);
            const foundry = access.liveFoundryRelease(p);
            return {
              slug: p.slug,
              name: p.name,
              description: p.description,
              visibility: p.visibility,
              url: projectUrl(p.slug),
              updated: p.updatedAt.toISOString(),
              code: live ? { files: live.fileCount, size: formatBytes(live.totalBytes) } : null,
              ...(access.dev
                ? {
                    devCode: (() => {
                      const dev = access.snapshots(p).find((s) => s.id === p.devSnapshotId);
                      return dev ? { files: dev.fileCount, size: formatBytes(dev.totalBytes) } : null;
                    })(),
                  }
                : {}),
              latestRelease: releases.find((r) => r.published)?.tag ?? null,
              foundryModule: foundry ? { id: foundry.packageId, version: foundry.packageVersion } : null,
            };
          }),
        ),
      ),
  );

  server.registerTool(
    "get_project",
    {
      title: "Project details",
      description:
        "Everything about one project: description, code snapshots, releases with their notes and files, the Foundry VTT module (if any) and the media gallery.",
      inputSchema: { project: projectArg },
      annotations: READ_ONLY,
    },
    ({ project: ref }) =>
      run(() => {
        const p = access.project(ref);
        const foundry = access.liveFoundryRelease(p);
        return json({
          slug: p.slug,
          name: p.name,
          ...(p.kind === "shared" ? { kind: "shared dev package", originPath: p.originPath } : {}),
          description: p.description,
          visibility: p.visibility,
          url: p.kind === "shared" ? undefined : projectUrl(p.slug),
          acceptsSuggestions: p.acceptSuggestions,
          updated: p.updatedAt.toISOString(),
          snapshots: access.snapshots(p).map((s) => ({
            id: s.id,
            code: s.channel,
            live: s.id === p.currentSnapshotId || s.id === p.devSnapshotId,
            message: s.message,
            files: s.fileCount,
            size: formatBytes(s.totalBytes),
            uploaded: s.createdAt.toISOString(),
          })),
          foundryModule: foundry
            ? {
                id: foundry.packageId,
                version: foundry.packageVersion,
                release: foundry.tag,
                manifestUrl: `${projectUrl(p.slug)}/module.json`,
              }
            : null,
          releases: access.releases(p).map((r) => ({
            tag: r.tag,
            title: r.title,
            published: r.published,
            publishedAt: r.publishedAt?.toISOString() ?? null,
            notes: r.notes,
            foundryModule: r.packageId ? { id: r.packageId, version: r.packageVersion, folderInZip: r.packageRoot ?? "" } : null,
            files: r.assets.map((a) => ({
              file: a.filename,
              id: a.id,
              size: formatBytes(a.size),
              downloads: a.downloadCount,
              isZip: /\.zip$/i.test(a.filename),
              isFoundryModule: a.id === r.packageAssetId,
            })),
          })),
          media: access.media(p).map((m) => ({
            id: m.id,
            kind: m.kind,
            caption: m.caption,
            file: m.filename || undefined,
            url: m.kind === "embed" ? m.url : `${origin}/media/${m.id}`,
            thumbnail: m.id === p.thumbnailMediaId || undefined,
          })),
        });
      }),
  );

  server.registerTool(
    "list_files",
    {
      title: "List files",
      description: "Lists the files of a project's code (the live upload by default), with sizes. Use path to narrow to a folder.",
      inputSchema: {
        project: projectArg,
        path: z.string().max(1000).optional().describe("Folder to list, e.g. \"src/scripts\". Default: the whole project."),
        recursive: z.boolean().optional().describe("Include sub-folders (default true). false lists one folder level."),
        code: codeArg,
        snapshot: snapshotArg,
      },
      annotations: READ_ONLY,
    },
    ({ project: ref, path: dir = "", recursive = true, code, snapshot }) =>
      run(async () => {
        const p = access.project(ref);
        const { loc, external } = await follow({ slug: p.slug, snapId: access.snapshotId(p, snapshot, code), path: dir, via: "" });
        if (external) return text(`${external.path} → ${external.target}\t(link; ${describeLink(external.path, external.target)})`);
        const { snapId, via } = loc;
        const info = await statPath(snapId, loc.path);
        if (!info) throw new NotFound(`No file or folder "${dir}" in ${p.slug}.`);
        if (info.type === "file") return text(`${info.path}\t${formatBytes(info.size)} (a file — use read_file)`);
        if (info.type === "link") throw new Error(`Unresolved link ${info.path}.`);

        const linkLine = (lp: string, target: string) => `${lp} → ${target}\t(link; ${describeLink(lp, target)})`;
        if (!recursive) {
          const lines = info.entries.map((e) =>
            e.type === "dir" ? `${e.path}/` : e.type === "link" ? linkLine(e.path, e.target!) : `${e.path}\t${formatBytes(e.size)}`,
          );
          return text(`${loc.slug}/${info.path || ""}${via} — ${info.entries.length} entries\n${lines.join("\n")}`);
        }
        const prefix = info.path ? `${info.path}/` : "";
        const files = (await listAllFiles(snapId)).filter((f) => f.startsWith(prefix));
        const links = (await readSnapshotLinks(snapId)).filter((l) => l.path.startsWith(prefix));
        const shown = files.slice(0, LIMITS.maxListEntries);
        const root = snapshotDir(snapId);
        const lines = await Promise.all(
          shown.map(async (f) => `${f}\t${formatBytes((await stat(path.join(root, f))).size)}`),
        );
        const more = files.length > shown.length ? `\n… ${files.length - shown.length} more; narrow with path.` : "";
        const linkBlock = links.length ? `\n\n${links.length} symbolic links:\n${links.map((l) => linkLine(l.path, l.target)).join("\n")}` : "";
        return text(`${loc.slug}/${prefix}${via} — ${files.length} files\n${lines.join("\n")}${more}${linkBlock}`);
      }),
  );

  server.registerTool(
    "read_file",
    {
      title: "Read a file",
      description:
        "Reads a source file with line numbers (number, tab, text). Long files come back in pages: call again with start_line to continue.",
      inputSchema: {
        project: projectArg,
        path: z.string().min(1).max(1000).describe("File path from list_files."),
        ...lineArgs,
        code: codeArg,
        snapshot: snapshotArg,
      },
      annotations: READ_ONLY,
    },
    ({ project: ref, path: file, start_line, end_line, code, snapshot }) =>
      run(async () => {
        const p = access.project(ref);
        const snapId = access.snapshotId(p, snapshot, code);
        const { loc: readFrom, external } = await follow({ slug: p.slug, snapId, path: file, via: "" });
        if (external) throw outside(external);
        const info = await statPath(readFrom.snapId, readFrom.path);
        if (!info || info.type !== "file") throw new NotFound(`No file "${readFrom.path}" in ${readFrom.slug}. Use list_files.`);
        if (info.size > LIMITS.maxFileBytes) throw new RangeError(`${info.path} is ${formatBytes(info.size)}, too large to read.`);
        const bytes = new Uint8Array(await readFile(path.join(snapshotDir(readFrom.snapId), info.path)));
        return text(numberedLines(`${readFrom.slug}/${info.path}${readFrom.via}`, decodeText(bytes, info.path), start_line, end_line));
      }),
  );

  server.registerTool(
    "search_code",
    {
      title: "Search code",
      description:
        "Searches the live code (public by default, or private dev code) of one project or all readable projects for text or a regular expression. Returns project/path:line: text for each match.",
      inputSchema: {
        query: z.string().min(1).max(500).describe("Text to find, or a JavaScript regular expression when regex is true."),
        project: projectArg.optional().describe("Limit to one project. Default: all readable projects."),
        regex: z.boolean().optional().describe("Treat query as a regular expression (default false)."),
        case_sensitive: z.boolean().optional().describe("Default false."),
        path_prefix: z.string().max(1000).optional().describe("Only files under this folder, e.g. \"module/scripts\"."),
        file_pattern: z.string().max(200).optional().describe("Only files matching this glob, e.g. \"*.js\" or \"src/**/*.ts\"."),
        max_results: z.number().int().min(1).max(500).optional().describe("Default 100."),
        code: codeArg,
      },
      annotations: READ_ONLY,
    },
    ({ query, project: ref, regex = false, case_sensitive = false, path_prefix, file_pattern, max_results = 100, code = "public" }) =>
      run(async () => {
        let matcher: RegExp;
        try {
          matcher = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), case_sensitive ? "" : "i");
        } catch (err) {
          throw new RangeError(`Invalid regular expression: ${(err as Error).message}`);
        }
        const glob = file_pattern ? globToRegExp(file_pattern) : null;
        const prefix = path_prefix?.replace(/^\/+|\/+$/g, "");
        if (code === "dev" && !access.dev) throw new NotFound('Private dev code needs access level "All projects + dev code".');
        const targets = ref ? [access.project(ref)] : code === "dev" ? [...access.projects(), ...access.sharedPackages()] : access.projects();
        const results: string[] = [];
        let filesSearched = 0;

        outer: for (const p of targets) {
          const snapId = code === "dev" || p.kind === "shared" ? p.devSnapshotId : p.currentSnapshotId;
          if (!snapId) continue;
          const root = snapshotDir(snapId);
          for (const f of await listAllFiles(snapId)) {
            if (prefix && !(f === prefix || f.startsWith(`${prefix}/`))) continue;
            if (glob && !glob.test(file_pattern!.includes("/") ? f : path.posix.basename(f))) continue;
            const full = path.join(root, f);
            if ((await stat(full)).size > 1024 * 1024) continue;
            const bytes = new Uint8Array(await readFile(full));
            if (isBinary(bytes)) continue;
            filesSearched++;
            const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
              const line = lines[i]!;
              if (line.length > 5000 || !matcher.test(line)) continue;
              const shown = line.trim().length > 300 ? `${line.trim().slice(0, 300)} …` : line.trim();
              results.push(`${p.slug}/${f}:${i + 1}: ${shown}`);
              if (results.length >= max_results) break outer;
            }
          }
        }
        if (results.length === 0) return text(`No matches for ${JSON.stringify(query)} (${filesSearched} files searched).`);
        const capped = results.length >= max_results ? `\n… stopped at ${max_results} matches; narrow the search or raise max_results.` : "";
        return text(`${results.length} matches (${filesSearched} files searched):\n${results.join("\n")}${capped}`);
      }),
  );

  server.registerTool(
    "list_zip_contents",
    {
      title: "List files in a zip",
      description:
        "Lists the files inside a .zip: a release upload (release + file) or a .zip that is part of the code (zip_path, optionally code: \"dev\"). Read one with read_release_file.",
      inputSchema: {
        project: projectArg,
        release: z.string().min(1).max(100).optional().describe("Release tag, e.g. \"v1.2.0\" (release uploads)."),
        file: z.string().min(1).max(300).optional().describe("The zip's file name (or id) from get_project (release uploads)."),
        zip_path: z.string().min(1).max(1000).optional().describe("Path of a .zip inside the code, from list_files."),
        code: codeArg,
        snapshot: snapshotArg,
      },
      annotations: READ_ONLY,
    },
    ({ project: ref, ...a }) =>
      run(async () => {
        const p = access.project(ref);
        const { label, bytes } = await loadZip(p, a);
        let entries;
        try {
          entries = listZipEntries(bytes);
        } catch {
          throw new RangeError(`${label} is not a zip archive.`);
        }
        const shown = entries.slice(0, LIMITS.maxListEntries);
        const more = entries.length > shown.length ? `\n… ${entries.length - shown.length} more.` : "";
        return text(`${label} — ${entries.length} files\n${shown.map((e) => `${e.path}\t${formatBytes(e.size)}`).join("\n")}${more}`);
      }),
  );

  server.registerTool(
    "read_release_file",
    {
      title: "Read an uploaded file or a file inside a zip",
      description:
        "Reads a text file uploaded to a release (release + file), with line numbers. For a .zip — a release upload or a .zip in the code (zip_path) — pass path to read a file inside it (see list_zip_contents).",
      inputSchema: {
        project: projectArg,
        release: z.string().min(1).max(100).optional().describe("Release tag, e.g. \"v1.2.0\" (release uploads)."),
        file: z.string().min(1).max(300).optional().describe("File name (or id) from get_project (release uploads)."),
        zip_path: z.string().min(1).max(1000).optional().describe("Path of a .zip inside the code, from list_files."),
        code: codeArg,
        snapshot: snapshotArg,
        path: z.string().max(1000).optional().describe("For zips: path of the file inside the zip."),
        ...lineArgs,
      },
      annotations: READ_ONLY,
    },
    ({ project: ref, path: inner, start_line, end_line, ...a }) =>
      run(async () => {
        const p = access.project(ref);
        const { label, bytes } = await loadZip(p, a);
        const asset = { filename: label };
        if (inner) {
          let entry: Uint8Array | null;
          try {
            entry = readZipEntry(bytes, inner.replace(/^\/+/, ""), LIMITS.maxFileBytes);
          } catch (err) {
            if (err instanceof RangeError) throw err;
            throw new RangeError(`${asset.filename} is not a zip archive.`);
          }
          if (!entry) throw new NotFound(`No "${inner}" inside ${asset.filename}. Use list_zip_contents.`);
          return text(numberedLines(`${asset.filename}:${inner}`, decodeText(entry, inner), start_line, end_line));
        }
        if (a.zip_path || /\.zip/i.test(asset.filename)) {
          throw new RangeError(`${asset.filename} is a zip: pass path to read a file inside it (see list_zip_contents).`);
        }
        if (bytes.byteLength > LIMITS.maxFileBytes) throw new RangeError(`${asset.filename} is too large to read as text.`);
        return text(numberedLines(asset.filename, decodeText(bytes, asset.filename), start_line, end_line));
      }),
  );

  server.registerTool(
    "view_image",
    {
      title: "View a gallery image",
      description: "Returns an image from a project's media gallery so you can see it. Videos and video links return their URL.",
      inputSchema: { project: projectArg, media_id: z.string().min(1).max(64).describe("Media id from get_project.") },
      annotations: READ_ONLY,
    },
    ({ project: ref, media_id }) =>
      run(async () => {
        const p = access.project(ref);
        const item = access.mediaItem(p, media_id);
        if (item.kind === "embed") return text(`Video link: ${item.url}${item.caption ? ` — ${item.caption}` : ""}`);
        const url = `${origin}/media/${item.id}`;
        if (item.kind === "video") {
          return text(`Video ${item.filename} (${formatBytes(item.size)}): ${url}${item.caption ? ` — ${item.caption}` : ""}`);
        }
        if (item.size > LIMITS.maxImageBytes) return text(`Image is ${formatBytes(item.size)}, too large to send. URL: ${url}`);
        const bytes = await readMedia(item.id);
        if (!bytes) throw new NotFound("The image file is missing on the server.");
        return {
          content: [
            { type: "image" as const, data: Buffer.from(bytes).toString("base64"), mimeType: item.contentType },
            { type: "text" as const, text: `${item.filename}${item.caption ? ` — ${item.caption}` : ""}\n${url}` },
          ],
        };
      }),
  );

  server.registerTool(
    "list_shared_packages",
    {
      title: "List shared dev packages",
      description:
        "Lists the private shared dev packages (code reused by several projects' harnesses and tooling), with the original location their links point to. Needs dev access.",
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        if (!access.dev) throw new NotFound('Shared dev packages need access level "All projects + dev code".');
        return json(
          await Promise.all(
            access.sharedPackages().map(async (pkg) => {
              const snap = access.snapshots(pkg).find((s) => s.id === pkg.devSnapshotId);
              return {
                slug: pkg.slug,
                name: pkg.name,
                description: pkg.description,
                originPath: pkg.originPath,
                code: snap ? { files: snap.fileCount, size: formatBytes(snap.totalBytes), uploaded: snap.createdAt.toISOString() } : null,
              };
            }),
          ),
        );
      }),
  );

  server.registerTool(
    "dev_guide",
    {
      title: "Dev code guide",
      description: "How to structure, package and upload dev code (harnesses, tooling) and shared packages so they work on any machine. Read before creating dev code.",
      annotations: READ_ONLY,
    },
    () => text(DEV_GUIDE),
  );

  server.registerTool(
    "get_dev_download",
    {
      title: "Download dev code for local use",
      description:
        "Returns short-lived download links (.zip with symbolic links kept) for a project's dev code or a shared package, the shared packages its links use, and a bash setup script that unpacks everything and re-points links (external ones via environment variables). Needs dev access.",
      inputSchema: { project: projectArg.describe("Project or shared package slug."), snapshot: snapshotArg },
      annotations: READ_ONLY,
    },
    ({ project: ref, snapshot }) =>
      run(async () => {
        if (!access.dev) throw new NotFound('Dev downloads need access level "All projects + dev code".');
        if (!downloadUrl) throw new NotFound("Downloads are not available on this server.");
        const p = access.project(ref);
        const snapId = access.snapshotId(p, snapshot, "dev");
        const setup = await buildDevSetup({ access, project: p, snapshotId: snapId, downloadUrl });
        return text(setup);
      }),
  );

  return server;
}
