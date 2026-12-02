/**
 * Symbolic links in uploaded code. Links are recorded (path → target) in a
 * sidecar file next to the snapshot, never created on disk: the server must
 * not follow upload-controlled links. Zips store a link as an entry whose
 * Unix mode is S_IFLNK and whose content is the target path.
 */

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const UNIX = 3;

function u16(b: Uint8Array, o: number) {
  return b[o]! | (b[o + 1]! << 8);
}
function u32(b: Uint8Array, o: number) {
  return (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
}
function u64(b: Uint8Array, o: number) {
  return u32(b, o) + u32(b, o + 4) * 2 ** 32;
}

/**
 * Names of the zip entries that are symbolic links, read from the central
 * directory (fflate doesn't expose file modes). Unparseable → no links.
 */
export function zipSymlinkNames(zip: Uint8Array): Set<string> {
  const links = new Set<string>();
  // End of central directory: last 22 bytes + up to 64 KB comment.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (u32(zip, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return links;
  let count = u16(zip, eocd + 10);
  let offset = u32(zip, eocd + 16);
  if (offset === 0xffffffff || count === 0xffff) {
    // Zip64: the locator sits just before the classic record.
    const loc = eocd - 20;
    if (loc < 0 || u32(zip, loc) !== 0x07064b50) return links;
    const z64 = u64(zip, loc + 8);
    if (u32(zip, z64) !== 0x06064b50) return links;
    count = u64(zip, z64 + 32);
    offset = u64(zip, z64 + 48);
  }
  const decoder = new TextDecoder();
  let p = offset;
  for (let n = 0; n < count && p + 46 <= zip.length; n++) {
    if (u32(zip, p) !== 0x02014b50) break;
    const madeByOs = zip[p + 5]!;
    const nameLen = u16(zip, p + 28);
    const extraLen = u16(zip, p + 30);
    const commentLen = u16(zip, p + 32);
    const mode = u32(zip, p + 38) >>> 16;
    if (madeByOs === UNIX && (mode & S_IFMT) === S_IFLNK) {
      links.add(decoder.decode(zip.subarray(p + 46, p + 46 + nameLen)));
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return links;
}

/** zipSync options that make an entry a symbolic link when unpacked on Unix. */
export const SYMLINK_ZIP_OPTIONS = { os: UNIX, attrs: ((S_IFLNK | 0o777) << 16) >>> 0 };

export interface SnapshotLink {
  path: string;
  target: string;
}

/** Whether a link target stays inside the snapshot (relative, no escaping ".."). */
export function isInternalTarget(linkPath: string, target: string): boolean {
  if (target.startsWith("/") || /^[a-zA-Z]:/.test(target)) return false;
  const parts = linkPath.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return false;
      parts.pop();
    } else parts.push(seg);
  }
  return true;
}

/** Resolves an internal link target to a snapshot-relative path. */
export function resolveInternalTarget(linkPath: string, target: string): string {
  const parts = linkPath.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}
