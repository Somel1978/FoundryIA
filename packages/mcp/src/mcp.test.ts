import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { strToU8, zipSync } from "fflate";

const tmp = mkdtempSync(path.join(tmpdir(), "foundry-mcp-"));
process.env.DATA_DIR = tmp;

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const db = await import("@foundry/db");
const storage = await import("@foundry/storage");
const mcp = await import("./index");

type ToolResult = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[] };

const downloads = path.join(tmp, "downloads");
async function connect(scope: "public" | "all" | "dev") {
  const server = mcp.createFoundryMcpServer({
    scope,
    origin: "https://code.example.com",
    // Tests serve the zips from disk; the site uses signed HTTPS links.
    downloadUrl: (snapshotId, name) => `file://${downloads}/${snapshotId}--${name}.zip`,
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;
  const textOf = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await call(name, args);
    return { error: Boolean(r.isError), text: r.content.map((c) => c.text ?? "").join("\n") };
  };
  return { client, call, textOf };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(24).fill(1)]);

before(async () => {
  const d = db.getDb();
  const pub = d.insert(db.projects).values({ slug: "stream-dock", name: "Stream Dock", visibility: "public" }).returning().get();
  const old = d.insert(db.snapshots).values({ projectId: pub.id, message: "old" }).returning().get();
  await storage.writeSnapshot(old.id, [{ path: "README.md", data: strToU8("old readme") }]);
  const snap = d.insert(db.snapshots).values({ projectId: pub.id, message: "v1" }).returning().get();
  const longFile = Array.from({ length: 2500 }, (_, i) => `line ${i + 1}`).join("\n");
  await storage.writeSnapshot(snap.id, [
    { path: "README.md", data: strToU8("# Stream Dock\n") },
    { path: "module/scripts/main.js", data: strToU8("export function hello() {\n  return 'Hello Foundry';\n}\n") },
    { path: "plugin/app.ts", data: strToU8("const greeting = 'hello plugin';\n") },
    { path: "big.txt", data: strToU8(longFile) },
    { path: "logo.bin", data: new Uint8Array([0, 1, 2, 3]) },
  ]);
  const dev = d.insert(db.snapshots).values({ projectId: pub.id, message: "harness", channel: "dev" }).returning().get();
  await storage.writeSnapshot(dev.id, [
    { path: "harness/run-tests.mjs", data: strToU8("// dev harness\nexport const DEV_ONLY_MARKER = 'harness-ok';\n") },
    { path: "DEV.md", data: strToU8("# Dev tooling\n") },
    { path: "dev.json", data: strToU8(JSON.stringify({ external: { FOUNDRY_ROOT: { default: "/home/claude/fvtt-src/x/foundryvtt", description: "Foundry install" } } })) },
    { path: "pkg/old.zip", data: zipSync({ "inside/notes.txt": strToU8("zip line 1\nzip line 2\n") }) },
  ], [
    { path: "harness/www/local.mjs", target: "../run-tests.mjs" },
    { path: "harness/www/scripts/foundry.mjs", target: "/home/claude/fvtt-src/x/foundryvtt/public/scripts/foundry.mjs" },
    { path: "harness/www/core", target: "/home/claude/shared/harness-core/lib" },
  ]);
  const shared = d.insert(db.projects).values({ slug: "harness-core", name: "Harness core", kind: "shared", visibility: "private", originPath: "/home/claude/shared/harness-core" }).returning().get();
  const sharedSnap = d.insert(db.snapshots).values({ projectId: shared.id, channel: "dev", message: "core" }).returning().get();
  await storage.writeSnapshot(sharedSnap.id, [
    { path: "lib/core.mjs", data: strToU8("export const SHARED_CORE = 'from shared';\n") },
    { path: "README.md", data: strToU8("# Harness core\n") },
  ]);
  d.update(db.projects).set({ devSnapshotId: sharedSnap.id }).where(db.eq(db.projects.id, shared.id)).run();
  d.update(db.projects).set({ currentSnapshotId: snap.id, devSnapshotId: dev.id }).where(db.eq(db.projects.id, pub.id)).run();

  const rel = d.insert(db.releases).values({ projectId: pub.id, tag: "v1.0.0", title: "First", published: true, publishedAt: new Date() }).returning().get();
  const zip = zipSync({ "module/module.json": strToU8('{"id":"stream-dock","version":"1.0.0"}'), "plugin/readme.txt": strToU8("plugin\nnotes") });
  const asset = d.insert(db.releaseAssets).values({ releaseId: rel.id, filename: "stream-dock.zip", size: zip.byteLength }).returning().get();
  await storage.saveReleaseAsset(asset.id, zip);
  const notes = d.insert(db.releaseAssets).values({ releaseId: rel.id, filename: "CHANGELOG.md", size: 12 }).returning().get();
  await storage.saveReleaseAsset(notes.id, strToU8("## 1.0.0\n- first"));
  d.insert(db.releases).values({ projectId: pub.id, tag: "v2.0.0-draft", title: "Draft" }).run();

  const img = d.insert(db.projectMedia).values({ projectId: pub.id, kind: "image", filename: "shot.png", contentType: "image/png", size: PNG.byteLength, caption: "Main panel" }).returning().get();
  await storage.saveMedia(img.id, PNG);

  const priv = d.insert(db.projects).values({ slug: "secret-tool", name: "Secret Tool", visibility: "private" }).returning().get();
  const ps = d.insert(db.snapshots).values({ projectId: priv.id }).returning().get();
  await storage.writeSnapshot(ps.id, [{ path: "index.js", data: strToU8("const hello = 'secret';\n") }]);
  d.update(db.projects).set({ currentSnapshotId: ps.id }).where(db.eq(db.projects.id, priv.id)).run();
});

after(() => rmSync(tmp, { recursive: true, force: true }));

describe("public-scope token", () => {
  test("exposes eleven read-only tools", async () => {
    const { client } = await connect("public");
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "dev_guide", "get_dev_download", "get_project", "list_files", "list_projects", "list_shared_packages",
      "list_zip_contents", "read_file", "read_release_file", "search_code", "view_image",
    ]);
    assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
  });

  test("lists only public projects", async () => {
    const { textOf } = await connect("public");
    const r = await textOf("list_projects");
    assert.match(r.text, /stream-dock/);
    assert.doesNotMatch(r.text, /secret-tool/);
    assert.equal((await textOf("get_project", { project: "secret-tool" })).error, true);
  });

  test("get_project hides drafts and old snapshots", async () => {
    const { textOf } = await connect("public");
    const info = JSON.parse((await textOf("get_project", { project: "stream-dock" })).text);
    assert.deepEqual(info.releases.map((r: { tag: string }) => r.tag), ["v1.0.0"]);
    assert.equal(info.snapshots.length, 1);
    assert.equal(info.media[0].url.startsWith("https://code.example.com/media/"), true);
  });

  test("lists files and reads them with line numbers", async () => {
    const { textOf } = await connect("public");
    const list = await textOf("list_files", { project: "stream-dock", path: "module" });
    assert.match(list.text, /module\/scripts\/main\.js/);
    assert.doesNotMatch(list.text, /plugin/);
    const file = await textOf("read_file", { project: "stream-dock", path: "module/scripts/main.js" });
    assert.match(file.text, /lines 1-3 of 3/);
    assert.match(file.text, /^2\t  return 'Hello Foundry';$/m);
  });

  test("pages long files and supports ranges", async () => {
    const { textOf } = await connect("public");
    const first = await textOf("read_file", { project: "stream-dock", path: "big.txt" });
    assert.match(first.text, /lines 1-2000 of 2500/);
    assert.match(first.text, /Continue with start_line=2001/);
    const range = await textOf("read_file", { project: "stream-dock", path: "big.txt", start_line: 2499, end_line: 2500 });
    assert.match(range.text, /^2499\tline 2499\n2500\tline 2500$/m);
  });

  test("refuses binary files, traversal and other snapshots", async () => {
    const { textOf } = await connect("public");
    assert.match((await textOf("read_file", { project: "stream-dock", path: "logo.bin" })).text, /binary/);
    assert.equal((await textOf("read_file", { project: "stream-dock", path: "../../etc/passwd" })).error, true);
    const old = db.getDb().select().from(db.snapshots).where(db.eq(db.snapshots.message, "old")).get()!;
    assert.match((await textOf("read_file", { project: "stream-dock", path: "README.md", snapshot: old.id })).text, /Only the live code/);
  });

  test("searches code across readable projects only", async () => {
    const { textOf } = await connect("public");
    const r = await textOf("search_code", { query: "hello" });
    assert.match(r.text, /stream-dock\/module\/scripts\/main\.js:1: export function hello\(\) \{/);
    assert.match(r.text, /stream-dock\/plugin\/app\.ts:1:/);
    assert.doesNotMatch(r.text, /secret/);
    const js = await textOf("search_code", { query: "hello", file_pattern: "*.js" });
    assert.doesNotMatch(js.text, /app\.ts/);
    const re = await textOf("search_code", { query: "return '\\w+ Foundry'", regex: true, project: "stream-dock" });
    assert.match(re.text, /main\.js:2:/);
    assert.equal((await textOf("search_code", { query: "(", regex: true })).error, true);
  });

  test("reads uploaded release files and inside zips", async () => {
    const { textOf } = await connect("public");
    const list = await textOf("list_zip_contents", { project: "stream-dock", release: "v1.0.0", file: "stream-dock.zip" });
    assert.match(list.text, /module\/module\.json/);
    assert.match(list.text, /plugin\/readme\.txt/);
    const inner = await textOf("read_release_file", { project: "stream-dock", release: "v1.0.0", file: "stream-dock.zip", path: "plugin/readme.txt" });
    assert.match(inner.text, /^2\tnotes$/m);
    const md = await textOf("read_release_file", { project: "stream-dock", release: "v1.0.0", file: "CHANGELOG.md" });
    assert.match(md.text, /^1\t## 1\.0\.0$/m);
    assert.equal((await textOf("list_zip_contents", { project: "stream-dock", release: "v2.0.0-draft", file: "x" })).error, true);
  });

  test("returns gallery images as image content", async () => {
    const { call } = await connect("public");
    const info = (await connect("public")).textOf;
    const media = JSON.parse((await info("get_project", { project: "stream-dock" })).text).media[0];
    const r = await call("view_image", { project: "stream-dock", media_id: media.id });
    assert.equal(r.content[0]!.type, "image");
    assert.equal(r.content[0]!.mimeType, "image/png");
    assert.deepEqual(new Uint8Array(Buffer.from(r.content[0]!.data!, "base64")), PNG);
  });
});

describe("all-scope token", () => {
  test("sees private projects, drafts and old snapshots", async () => {
    const { textOf } = await connect("all");
    assert.match((await textOf("list_projects")).text, /secret-tool/);
    assert.match((await textOf("read_file", { project: "secret-tool", path: "index.js" })).text, /secret/);
    const info = JSON.parse((await textOf("get_project", { project: "stream-dock" })).text);
    assert.equal(info.releases.length, 2);
    const old = info.snapshots.find((s: { message: string }) => s.message === "old");
    assert.match((await textOf("read_file", { project: "stream-dock", path: "README.md", snapshot: old.id })).text, /old readme/);
  });
});

describe("private dev code", () => {
  const devId = () => db.getDb().select().from(db.snapshots).where(db.eq(db.snapshots.channel, "dev")).get()!.id;

  test("is invisible to public and all-projects tokens", async () => {
    for (const scope of ["public", "all"] as const) {
      const { textOf } = await connect(scope);
      const files = await textOf("list_files", { project: "stream-dock", code: "dev" });
      assert.equal(files.error, true);
      assert.match(files.text, /All projects \+ dev code/);
      assert.equal((await textOf("read_file", { project: "stream-dock", path: "harness/run-tests.mjs", snapshot: devId() })).error, true);
      assert.equal((await textOf("search_code", { query: "DEV_ONLY_MARKER", code: "dev" })).error, true);
      assert.doesNotMatch((await textOf("search_code", { query: "DEV_ONLY_MARKER" })).text, /harness/);
      const info = JSON.parse((await textOf("get_project", { project: "stream-dock" })).text);
      assert.ok(info.snapshots.every((s: { code: string }) => s.code === "public"));
      assert.doesNotMatch((await textOf("list_projects")).text, /devCode/);
    }
  });

  test("is readable, listable and searchable with dev access", async () => {
    const { textOf } = await connect("dev");
    assert.match((await textOf("list_files", { project: "stream-dock", code: "dev" })).text, /harness\/run-tests\.mjs/);
    assert.match((await textOf("read_file", { project: "stream-dock", path: "harness/run-tests.mjs", code: "dev" })).text, /^2\texport const DEV_ONLY_MARKER/m);
    assert.match((await textOf("read_file", { project: "stream-dock", path: "harness/run-tests.mjs", snapshot: devId() })).text, /harness-ok/);
    assert.match((await textOf("search_code", { query: "DEV_ONLY_MARKER", code: "dev" })).text, /stream-dock\/harness\/run-tests\.mjs:2:/);
    const info = JSON.parse((await textOf("get_project", { project: "stream-dock" })).text);
    assert.ok(info.snapshots.some((s: { code: string; live: boolean }) => s.code === "dev" && s.live));
    assert.match((await textOf("list_projects")).text, /"devCode"/);
    // Public code is still the default.
    assert.match((await textOf("read_file", { project: "stream-dock", path: "README.md" })).text, /Stream Dock/);
    assert.equal((await textOf("list_files", { project: "secret-tool", code: "dev" })).error, true); // no dev upload there
  });
});

describe("links, shared packages, zips in code, setup", () => {
  test("shared packages are only visible with dev access", async () => {
    for (const scope of ["public", "all"] as const) {
      const { textOf } = await connect(scope);
      assert.doesNotMatch((await textOf("list_projects")).text, /harness-core/);
      assert.equal((await textOf("get_project", { project: "harness-core" })).error, true);
      assert.equal((await textOf("list_shared_packages")).error, true);
    }
    const { textOf } = await connect("dev");
    assert.doesNotMatch((await textOf("list_projects")).text, /harness-core/);
    const pkgs = JSON.parse((await textOf("list_shared_packages")).text);
    assert.equal(pkgs[0].slug, "harness-core");
    assert.equal(pkgs[0].originPath, "/home/claude/shared/harness-core");
    assert.match((await textOf("read_file", { project: "harness-core", path: "lib/core.mjs" })).text, /SHARED_CORE/);
    assert.match((await textOf("search_code", { query: "SHARED_CORE", code: "dev" })).text, /harness-core\/lib\/core\.mjs:1:/);
  });

  test("lists links and follows internal and shared ones", async () => {
    const { textOf } = await connect("dev");
    const list = (await textOf("list_files", { project: "stream-dock", code: "dev", path: "harness/www" })).text;
    assert.match(list, /harness\/www\/local\.mjs → \.\.\/run-tests\.mjs\t\(link; internal: harness\/run-tests\.mjs\)/);
    assert.match(list, /harness\/www\/core → \/home\/claude\/shared\/harness-core\/lib\t\(link; shared package "harness-core": lib\)/);
    assert.match(list, /foundry\.mjs → \/home\/claude\/fvtt-src\/.*\(link; external, not stored here\)/);
    const viaInternal = await textOf("read_file", { project: "stream-dock", code: "dev", path: "harness/www/local.mjs" });
    assert.match(viaInternal.text, /via link harness\/www\/local\.mjs/);
    assert.match(viaInternal.text, /DEV_ONLY_MARKER/);
    const external = await textOf("read_file", { project: "stream-dock", code: "dev", path: "harness/www/scripts/foundry.mjs" });
    assert.equal(external.error, true);
    assert.match(external.text, /not stored here/);
    // A link to a folder: files and folders under it are reachable too.
    const viaFolder = await textOf("read_file", { project: "stream-dock", code: "dev", path: "harness/www/core/core.mjs" });
    assert.equal(viaFolder.error, false);
    assert.match(viaFolder.text, /harness-core\/lib\/core\.mjs \(via link harness\/www\/core\)/);
    assert.match(viaFolder.text, /SHARED_CORE/);
    const folder = await textOf("list_files", { project: "stream-dock", code: "dev", path: "harness/www/core" });
    assert.match(folder.text, /lib\/core\.mjs/);
    const underExternal = await textOf("read_file", { project: "stream-dock", code: "dev", path: "harness/www/scripts/foundry.mjs/x" });
    assert.equal(underExternal.error, true);
    // Climbing out of the shared package through the link is refused.
    const traversal = await textOf("read_file", { project: "stream-dock", code: "dev", path: "harness/www/core/../../../../etc/passwd" });
    assert.equal(traversal.error, true);
  });

  test("reads zips that are part of the code", async () => {
    const { textOf } = await connect("dev");
    assert.match((await textOf("list_zip_contents", { project: "stream-dock", code: "dev", zip_path: "pkg/old.zip" })).text, /inside\/notes\.txt/);
    const r = await textOf("read_release_file", { project: "stream-dock", code: "dev", zip_path: "pkg/old.zip", path: "inside/notes.txt" });
    assert.match(r.text, /^2\tzip line 2$/m);
    assert.equal((await textOf("list_zip_contents", { project: "stream-dock" })).error, true);
  });

  test("get_dev_download's script rebuilds a working tree on another machine", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdirSync, readlinkSync, readFileSync: rf, writeFileSync } = await import("node:fs");
    mkdirSync(downloads, { recursive: true });
    const pub = db.getDb().select().from(db.projects).where(db.eq(db.projects.slug, "stream-dock")).get()!;
    const core = db.getDb().select().from(db.projects).where(db.eq(db.projects.slug, "harness-core")).get()!;
    writeFileSync(path.join(downloads, `${pub.devSnapshotId}--stream-dock.zip`), await storage.zipSnapshot(pub.devSnapshotId!, "stream-dock"));
    writeFileSync(path.join(downloads, `${core.devSnapshotId}--harness-core.zip`), await storage.zipSnapshot(core.devSnapshotId!, "harness-core"));

    const { textOf } = await connect("dev");
    assert.equal((await (await connect("all")).textOf("get_dev_download", { project: "stream-dock" })).error, true);
    const out = (await textOf("get_dev_download", { project: "stream-dock" })).text;
    assert.match(out, /Shared packages used: harness-core/);
    assert.match(out, /set: FOUNDRY_ROOT \(default \/home\/claude\/fvtt-src\/x\/foundryvtt — Foundry install\)/);
    const script = out.slice(out.indexOf("```bash\n") + 8, out.lastIndexOf("```"));
    const scriptPath = path.join(tmp, "setup.sh");
    writeFileSync(scriptPath, script);
    const dest = path.join(tmp, "machine2");
    execFileSync("bash", [scriptPath, dest], { env: { ...process.env, FOUNDRY_ROOT: "/opt/foundry v14" }, stdio: "pipe" });

    const base = path.join(dest, "stream-dock");
    assert.equal(readlinkSync(path.join(base, "harness/www/local.mjs")), "../run-tests.mjs");
    assert.equal(readlinkSync(path.join(base, "harness/www/scripts/foundry.mjs")), "/opt/foundry v14/public/scripts/foundry.mjs");
    assert.equal(readlinkSync(path.join(base, "harness/www/core")), path.join(dest, "shared/harness-core/lib"));
    assert.match(rf(path.join(base, "harness/www/core/core.mjs"), "utf8"), /SHARED_CORE/); // the link resolves to real files
    assert.match(rf(path.join(base, "harness/www/local.mjs"), "utf8"), /DEV_ONLY_MARKER/);
  });
});

describe("tokens", () => {
  test("are verified by hash and can be revoked", () => {
    const { token, record } = mcp.createApiToken("Claude Code", "public");
    assert.match(token, /^fvtt_[\w-]{40,}$/);
    assert.notEqual(record.tokenHash, token);
    assert.equal(mcp.verifyApiToken(token)?.id, record.id);
    assert.equal(mcp.verifyApiToken(`${token}x`), null);
    assert.equal(mcp.verifyApiToken("Bearer nonsense"), null);
    mcp.deleteApiToken(record.id);
    assert.equal(mcp.verifyApiToken(token), null);
  });
});
