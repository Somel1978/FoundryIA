/** Runtime settings read from the environment (see .env.example). */

function intEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Largest request body accepted for uploads. Cloudflare rejects bodies over
 * 100 MB on Free/Pro plans (200 MB Business, 500 MB Enterprise), so keep this
 * at or below your plan's limit when serving through a tunnel.
 */
export const MAX_UPLOAD_BYTES = intEnv("MAX_UPLOAD_MB", 100) * 1024 * 1024;

/**
 * Public address of the site, e.g. "https://code.example.com". Used for links
 * that leave the site and must never change, such as Foundry VTT manifest
 * URLs (installed modules remember them for update checks). Falls back to the
 * Host / X-Forwarded-Proto headers that Cloudflare Tunnel forwards.
 */
export function configuredPublicUrl(): string | null {
  const raw = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}
