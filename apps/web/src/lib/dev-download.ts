import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived signed links to download a code upload as a .zip, handed to
 * agents by get_dev_download so a setup script can fetch with plain curl.
 * Signed with SESSION_SECRET; valid for 30 minutes.
 */
const TTL_MS = 30 * 60 * 1000;

function secret(): string {
  const s = process.env.SESSION_SECRET?.trim();
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required for dev downloads.");
  return `dev-only-insecure-secret::${process.env.ADMIN_PASSWORD ?? ""}`;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(`dev-download:${payload}`).digest("base64url");

export function devDownloadUrl(origin: string, snapshotId: string, folderName: string): string {
  const name = folderName.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 64) || "code";
  const payload = Buffer.from(JSON.stringify({ s: snapshotId, n: name, e: Date.now() + TTL_MS })).toString("base64url");
  return `${origin}/api/dev/download/${payload}.${sign(payload)}`;
}

export function verifyDevDownload(token: string): { snapshotId: string; name: string } | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { s?: string; n?: string; e?: number };
    if (!data.s || !data.n || !data.e || data.e < Date.now()) return null;
    return { snapshotId: data.s, name: data.n };
  } catch {
    return null;
  }
}
