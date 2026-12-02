import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { strToU8, unzipSync, zipSync } from "fflate";

const tmp = mkdtempSync(path.join(tmpdir(), "foundry-storage-"));
process.env.DATA_DIR = tmp;

const storage = await import("./index");
const { normalizeRelativePath, UnsafePathError } = storage;

describe("normalizeRelativePath", () => {
  test("cleans harmless paths", () => {
    assert.equal(normalizeRelativePath("./src//a\\b.ts"), "src/a/b.ts");
    assert.equal(normalizeRelativePath(""), "");
  });

  test("rejects traversal and absolute paths", () => {
    for (const p of ["../x", "a/../../x", "/etc/passwd", "C:/win", "a\0b"]) {
      assert.throws(() => normalizeRelativePath(p), UnsafePathError, p);
    }
  });
});

describe("snapshots", () => {
  before(() => {});
  after(() => rmSync(tmp, { recursive: true, force: true }));

  test("extracts a zip, strips the common root and ignores junk", async () => {
    const zip = zipSync({
      "repo-main/README.md": strToU8("# Hello"),
      "repo-main/src/index.ts": strToU8("export const x = 1;"),
      "repo-main/node_modules/dep/index.js": strToU8("junk"),
      "repo-main/.git/HEAD": strToU8("ref"),
    });
    const res = await storage.writeSnapshotFromZip("snap1", zip);
    assert.equal(res.fileCount, 2);
    assert.deepEqual(await storage.listAllFiles("snap1"), ["README.md", "src/index.ts"]);

    const root = await storage.statPath("snap1", "");
    assert.equal(root?.type, "dir");
    assert.deepEqual(
      root?.type === "dir" && root.entries.map((e) => `${e.type}:${e.name}`),
      ["dir:src", "file:README.md"],
    );

    const file = await storage.readSnapshotFile("snap1", "src/index.ts");
    assert.equal(file?.text, "export const x = 1;");
    assert.equal(file?.binary, false);
  });

  test("rejects zip-slip entries", async () => {
    const zip = zipSync({ "../evil.txt": strToU8("nope") });
    await assert.rejects(storage.writeSnapshotFromZip("snap2", zip), UnsafePathError);
  });

  test("derives a new snapshot with a changed file", async () => {
    await storage.deriveSnapshot("snap1", "snap3", [{ path: "src/index.ts", data: strToU8("export const x = 2;") }]);
    assert.equal((await storage.readSnapshotFile("snap3", "src/index.ts"))?.text, "export const x = 2;");
    assert.equal((await storage.readSnapshotFile("snap1", "src/index.ts"))?.text, "export const x = 1;");
  });

  test("detects binary files", async () => {
    await storage.writeSnapshot("snap4", [{ path: "img.bin", data: new Uint8Array([1, 0, 2]) }]);
    assert.equal((await storage.readSnapshotFile("snap4", "img.bin"))?.binary, true);
  });

  test("rejects unsafe snapshot ids", () => {
    assert.throws(() => storage.snapshotDir("../x"), UnsafePathError);
  });
});

describe("media", () => {
  test("sniffs allowed formats from magic bytes", () => {
    const pad = (b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);
    assert.equal(storage.sniffMedia(pad([0xff, 0xd8, 0xff, 0xe0]))?.contentType, "image/jpeg");
    assert.equal(storage.sniffMedia(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.contentType, "image/png");
    assert.equal(storage.sniffMedia(strToU8("RIFF\0\0\0\0WEBPVP8 ...."))?.contentType, "image/webp");
    assert.equal(storage.sniffMedia(strToU8("\0\0\0\x18ftypisom...."))?.kind, "video");
    assert.equal(storage.sniffMedia(pad([0x1a, 0x45, 0xdf, 0xa3]))?.contentType, "video/webm");
  });

  test("rejects SVG, HTML and unknown data", () => {
    assert.equal(storage.sniffMedia(strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')), null);
    assert.equal(storage.sniffMedia(strToU8("<!doctype html><script>alert(1)</script>")), null);
    assert.equal(storage.sniffMedia(new Uint8Array(4)), null);
  });

  test("stores, ranges and deletes media", async () => {
    await storage.saveMedia("m1", strToU8("0123456789"));
    assert.equal(storage.mediaSize("m1"), 10);
    const text = await new Response(storage.mediaStream("m1", { start: 2, end: 5 })).text();
    assert.equal(text, "2345");
    await storage.deleteMedia("m1");
    assert.equal(storage.mediaSize("m1"), null);
  });
});

describe("foundry module zips", () => {
  const manifest = (m: object) => strToU8(JSON.stringify(m));
  const good = { id: "my-module", title: "My Module", version: "1.2.0", compatibility: { minimum: "12", verified: "13" } };

  test("reads a valid module.json at the zip root", () => {
    const r = storage.inspectFoundryModuleZip(zipSync({ "module.json": manifest(good), "scripts/main.js": strToU8("x") }));
    assert.ok(r.ok);
    assert.equal(r.ok && r.manifest.id, "my-module");
    assert.deepEqual(r.ok && r.warnings, []);
  });

  test("handles a UTF-8 BOM and warns about missing compatibility", () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...manifest({ id: "a", title: "A", version: "1" })]);
    const r = storage.inspectFoundryModuleZip(zipSync({ "module.json": bom }));
    assert.ok(r.ok);
    assert.match(r.ok ? r.warnings[0]! : "", /compatibility/);
  });

  test("finds module.json in a subfolder next to other things and repacks it", () => {
    const zip = zipSync({
      "module/module.json": manifest(good),
      "module/scripts/main.js": strToU8("main"),
      "plugin/manifest.json": strToU8("{}"),
      "README.md": strToU8("readme"),
      "__MACOSX/module/._module.json": strToU8("junk"),
    });
    const r = storage.inspectFoundryModuleZip(zip);
    assert.ok(r.ok);
    assert.equal(r.ok && r.root, "module/");
    const repacked = unzipSync(storage.repackFoundryModule(zip, "module/"));
    assert.deepEqual(Object.keys(repacked).sort(), ["module.json", "scripts/main.js"]);
  });

  test("root module.json wins over nested ones; same-level duplicates are rejected", () => {
    const root = storage.inspectFoundryModuleZip(zipSync({ "module.json": manifest(good), "vendor/x/module.json": manifest(good) }));
    assert.equal(root.ok && root.root, "");
    const dup = storage.inspectFoundryModuleZip(zipSync({ "a/module.json": manifest(good), "b/module.json": manifest(good) }));
    assert.equal(dup.ok, false);
    assert.match(!dup.ok ? dup.errors[0]! : "", /more than one/);
  });

  test("rejects missing manifest, bad JSON, bad id and missing version", () => {
    const cases: [Record<string, Uint8Array>, RegExp][] = [
      [{ "readme.md": strToU8("hi") }, /No module.json/],
      [{ "module.json": strToU8("{ nope") }, /not valid JSON/],
      [{ "module.json": manifest({ ...good, id: "My_Module" }) }, /lower-case/],
      [{ "module.json": manifest({ ...good, version: "" }) }, /version/],
    ];
    for (const [files, re] of cases) {
      const r = storage.inspectFoundryModuleZip(zipSync(files));
      assert.equal(r.ok, false);
      assert.match(!r.ok ? r.errors.join(" ") : "", re);
    }
    assert.equal(storage.inspectFoundryModuleZip(strToU8("not a zip")).ok, false);
  });

  test("picks the live release by highest version, then latest publish", () => {
    const r = (tag: string, packageVersion: string | null, day: number) => ({ tag, packageVersion, publishedAt: new Date(2026, 0, day) });
    const pick = (list: ReturnType<typeof r>[]) => storage.pickLiveRelease(list)?.tag;
    assert.equal(pick([r("a", "1.2.0", 1), r("b", "1.10.0", 2), r("c", "0.9.0", 3)]), "b");
    assert.equal(pick([r("a", "1.0.0", 1), r("b", "1.0.0", 5)]), "b");
    assert.equal(pick([r("a", null, 1)]), undefined);
    assert.equal(pick([]), undefined);
  });

  test("compares versions like Foundry", () => {
    assert.equal(storage.isNewerVersion("1.10.0", "1.9.9"), true);
    assert.equal(storage.isNewerVersion("1.2.0", "1.2.0"), false);
    assert.equal(storage.isNewerVersion("1.2", "1.2.1"), false);
    assert.equal(storage.isNewerVersion("2.0.0", "1.99.0"), true);
  });
});

describe("zip helpers", () => {
  const zip = zipSync({ "a/b.txt": strToU8("hello"), "c.json": strToU8("{}"), "big.bin": new Uint8Array(5000) });

  test("lists entries without inflating", () => {
    assert.deepEqual(storage.listZipEntries(zip), [
      { path: "a/b.txt", size: 5 },
      { path: "big.bin", size: 5000 },
      { path: "c.json", size: 2 },
    ]);
  });

  test("reads one entry, null when missing, refuses oversized", () => {
    assert.equal(new TextDecoder().decode(storage.readZipEntry(zip, "a/b.txt", 1000)!), "hello");
    assert.equal(storage.readZipEntry(zip, "nope.txt", 1000), null);
    assert.throws(() => storage.readZipEntry(zip, "big.bin", 1000), RangeError);
  });
});

describe("symbolic links", () => {
  test("zip -y uploads keep links as links (never written as files)", async () => {
    // Made with Info-ZIP `zip -qry`: two absolute links (file + folder) and one relative link.
    const zip = new Uint8Array(readFileSync(new URL("./fixtures/links-zip-y.zip", import.meta.url)));
    assert.deepEqual([...storage.zipSymlinkNames(zip)].sort(), [
      "pkg/harness/www/css",
      "pkg/harness/www/scripts/foundry.mjs",
      "pkg/harness/www/scripts/local.mjs",
    ]);
    const res = await storage.writeSnapshotFromZip("lnk1", zip);
    assert.equal(res.fileCount, 1); // only harness/run.mjs is a real file
    const links = await storage.readSnapshotLinks("lnk1");
    assert.deepEqual(links, [
      { path: "harness/www/css", target: "/home/claude/fvtt-src/x/foundryvtt/public/css" },
      { path: "harness/www/scripts/foundry.mjs", target: "/home/claude/fvtt-src/x/foundryvtt/public/scripts/foundry.mjs" },
      { path: "harness/www/scripts/local.mjs", target: "../../run.mjs" },
    ]);
    const dir = await storage.statPath("lnk1", "harness/www/scripts");
    assert.equal(dir?.type, "dir");
    assert.deepEqual(dir?.type === "dir" && dir.entries.map((e) => `${e.type}:${e.name}`), ["link:foundry.mjs", "link:local.mjs"]);
    assert.deepEqual(await storage.statPath("lnk1", "harness/www/css"), { type: "link", path: "harness/www/css", target: "/home/claude/fvtt-src/x/foundryvtt/public/css" });
    assert.equal(await storage.readSnapshotFile("lnk1", "harness/www/scripts/foundry.mjs"), null);
  });

  test("downloads recreate links and copies keep them", async () => {
    const zip = await storage.zipSnapshot("lnk1", "out");
    assert.deepEqual([...storage.zipSymlinkNames(zip)].sort(), ["out/harness/www/css", "out/harness/www/scripts/foundry.mjs", "out/harness/www/scripts/local.mjs"]);
    await storage.deriveSnapshot("lnk1", "lnk2", []);
    assert.equal((await storage.readSnapshotLinks("lnk2")).length, 3);
    await storage.deleteSnapshot("lnk2");
    assert.deepEqual(await storage.readSnapshotLinks("lnk2"), []);
  });

  test("classifies link targets", () => {
    assert.equal(storage.isInternalTarget("a/b/link", "../c.txt"), true);
    assert.equal(storage.resolveInternalTarget("a/b/link", "../c.txt"), "a/c.txt");
    assert.equal(storage.isInternalTarget("a/link", "../../etc/passwd"), false);
    assert.equal(storage.isInternalTarget("a/link", "/abs/path"), false);
  });

  test("zips without links still upload as before", () => {
    assert.equal(storage.zipSymlinkNames(zipSync({ "a.txt": strToU8("x") })).size, 0);
    assert.equal(storage.zipSymlinkNames(strToU8("not a zip")).size, 0);
  });
});
