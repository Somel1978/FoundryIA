import { unzipSync } from "fflate";

export interface ZipEntryInfo {
  path: string;
  /** Uncompressed size in bytes. */
  size: number;
}

/** Lists the files in a zip without inflating anything. */
export function listZipEntries(zip: Uint8Array): ZipEntryInfo[] {
  const entries: ZipEntryInfo[] = [];
  unzipSync(zip, {
    filter: (f) => {
      if (!f.name.endsWith("/")) entries.push({ path: f.name, size: f.originalSize });
      return false; // never decompress while listing
    },
  });
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Inflates a single file from a zip. Returns null when it doesn't exist and
 * throws when its declared size exceeds `maxBytes` (zip-bomb guard).
 */
export function readZipEntry(zip: Uint8Array, path: string, maxBytes: number): Uint8Array | null {
  let tooLarge = false;
  const found = unzipSync(zip, {
    filter: (f) => {
      if (f.name !== path) return false;
      if (f.originalSize > maxBytes) {
        tooLarge = true;
        return false;
      }
      return true;
    },
  });
  if (tooLarge) throw new RangeError(`${path} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`);
  return found[path] ?? null;
}
