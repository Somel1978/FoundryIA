import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  and,
  desc,
  eq,
  getDb,
  lt,
  oauthClients,
  oauthCodes,
  oauthGrants,
  oauthTokens,
  type ApiTokenScope,
  type OAuthClient,
  type OAuthGrant,
} from "@foundry/db";

/**
 * A small OAuth 2.1 authorization server for the MCP endpoint, as Claude's
 * connectors expect: authorization code + PKCE (S256), public clients via
 * Dynamic Client Registration (RFC 7591) or Client ID Metadata Documents,
 * rotating refresh tokens. All secrets are stored as SHA-256 hashes.
 */

export const ACCESS_TOKEN_TTL_S = 60 * 60; // 1 hour
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, renewed on every refresh
const CODE_TTL_MS = 10 * 60 * 1000;
const CIMD_CACHE_MS = 24 * 60 * 60 * 1000;

/** OAuth scope strings ↔ what the token may read. */
export const OAUTH_SCOPES: Record<string, ApiTokenScope> = { "mcp:public": "public", "mcp:all": "all" };
export const scopeString = (scope: ApiTokenScope) => (scope === "all" ? "mcp:all" : "mcp:public");

export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
  ) {
    super(description);
  }
  toJSON() {
    return { error: this.error, error_description: this.description };
  }
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const randomToken = (prefix: string) => prefix + randomBytes(32).toString("base64url");

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https anywhere, or http only to this computer (Claude Code's local callback). */
export function isAllowedRedirectUri(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/** Exact match, except loopback redirects may use any port (RFC 8252 §7.3). */
export function redirectUriMatches(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) return false;
  const loopbackHost = (h: string) => (h === "127.0.0.1" || h === "localhost" ? "loopback" : h);
  return registered.some((r) => {
    try {
      const reg = new URL(r);
      return (
        reg.protocol === "http:" &&
        loopbackHost(reg.hostname) === loopbackHost(url.hostname) &&
        reg.pathname === url.pathname &&
        reg.search === url.search
      );
    } catch {
      return false;
    }
  });
}

function validateRedirectUris(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 10) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must list 1–10 addresses.");
  }
  for (const uri of value) {
    if (typeof uri !== "string" || uri.length > 500 || !isAllowedRedirectUri(uri)) {
      throw new OAuthError("invalid_redirect_uri", `Redirect address not allowed: ${String(uri).slice(0, 100)}`);
    }
  }
  return value as string[];
}

/** RFC 7591 Dynamic Client Registration (public clients only). */
export function registerClient(body: unknown) {
  if (!body || typeof body !== "object") throw new OAuthError("invalid_client_metadata", "Expected a JSON object.");
  const meta = body as Record<string, unknown>;
  const redirectUris = validateRedirectUris(meta.redirect_uris);
  const name = typeof meta.client_name === "string" && meta.client_name.trim() ? meta.client_name.trim().slice(0, 100) : "MCP client";
  const client = getDb()
    .insert(oauthClients)
    .values({ id: `dcr_${randomBytes(16).toString("hex")}`, kind: "dcr", name, redirectUris: JSON.stringify(redirectUris) })
    .returning()
    .get();
  return {
    client_id: client.id,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") || v6.startsWith("::ffff:");
}

export type MetadataFetcher = (url: string) => Promise<unknown>;

/** Fetches a Client ID Metadata Document: https only, public addresses only, small and fast. */
export const fetchClientMetadata: MetadataFetcher = async (url) => {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || isIP(parsed.hostname.replace(/^\[|\]$/g, "")) || LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new OAuthError("invalid_client", "Client metadata must be served over https from a public host name.");
  }
  const addresses = await lookup(parsed.hostname, { all: true }).catch(() => []);
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new OAuthError("invalid_client", "Client metadata host does not resolve to a public address.");
  }
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new OAuthError("invalid_client", `Client metadata could not be fetched (HTTP ${res.status}).`);
  const text = await res.text();
  if (text.length > 64 * 1024) throw new OAuthError("invalid_client", "Client metadata document is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new OAuthError("invalid_client", "Client metadata is not valid JSON.");
  }
};

/** Looks up a client: a registered (DCR) id, or a metadata-document URL (CIMD). */
export async function resolveClient(clientId: string, fetcher: MetadataFetcher = fetchClientMetadata): Promise<OAuthClient> {
  const db = getDb();
  const existing = db.select().from(oauthClients).where(eq(oauthClients.id, clientId)).get();
  const isUrl = clientId.startsWith("https://");
  if (existing && (!isUrl || (existing.fetchedAt && Date.now() - existing.fetchedAt.getTime() < CIMD_CACHE_MS))) {
    return existing;
  }
  if (!isUrl) throw new OAuthError("invalid_client", "Unknown client. Register it first.", 401);

  const doc = (await fetcher(clientId)) as Record<string, unknown> | null;
  if (!doc || typeof doc !== "object" || doc.client_id !== clientId) {
    throw new OAuthError("invalid_client", "Client metadata client_id does not match its URL.");
  }
  const redirectUris = validateRedirectUris(doc.redirect_uris);
  const name =
    typeof doc.client_name === "string" && doc.client_name.trim() ? doc.client_name.trim().slice(0, 100) : new URL(clientId).hostname;
  const values = { kind: "cimd" as const, name, redirectUris: JSON.stringify(redirectUris), fetchedAt: new Date() };
  return db
    .insert(oauthClients)
    .values({ id: clientId, ...values })
    .onConflictDoUpdate({ target: oauthClients.id, set: values })
    .returning()
    .get();
}

export function clientRedirectUris(client: OAuthClient): string[] {
  return JSON.parse(client.redirectUris) as string[];
}

// ---------------------------------------------------------------------------
// Authorization code flow
// ---------------------------------------------------------------------------

export interface AuthorizationRequest {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  scope: ApiTokenScope;
  resource: string;
}

/** Records the admin's approval and returns a one-time code for the client. */
export function approveAuthorization(req: AuthorizationRequest): string {
  const db = getDb();
  const code = randomToken("fvac_");
  db.transaction((tx) => {
    const grant = tx
      .insert(oauthGrants)
      .values({
        clientId: req.client.id,
        clientName: req.client.name,
        redirectHost: new URL(req.redirectUri).host,
        scope: req.scope,
      })
      .returning()
      .get();
    tx.insert(oauthCodes)
      .values({
        codeHash: sha256(code),
        grantId: grant.id,
        redirectUri: req.redirectUri,
        codeChallenge: req.codeChallenge,
        resource: req.resource,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      })
      .run();
  });
  return code;
}

function issueTokens(grant: OAuthGrant, resource: string) {
  const db = getDb();
  const access = randomToken("fvat_");
  const refresh = randomToken("fvrt_");
  const now = Date.now();
  db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, new Date(now))).run(); // housekeeping
  db.insert(oauthTokens)
    .values([
      { tokenHash: sha256(access), grantId: grant.id, kind: "access", resource, expiresAt: new Date(now + ACCESS_TOKEN_TTL_S * 1000) },
      { tokenHash: sha256(refresh), grantId: grant.id, kind: "refresh", resource, expiresAt: new Date(now + REFRESH_TOKEN_TTL_MS) },
    ])
    .run();
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refresh,
    scope: scopeString(grant.scope),
  };
}

const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

export interface TokenRequest {
  grantType: string;
  clientId: string;
  code?: string;
  redirectUri?: string;
  codeVerifier?: string;
  refreshToken?: string;
  resource?: string;
}

/** The token endpoint: authorization_code (with PKCE) and refresh_token grants. */
export function exchangeToken(req: TokenRequest) {
  const db = getDb();
  if (!req.clientId) throw new OAuthError("invalid_client", "client_id is required.", 401);

  if (req.grantType === "authorization_code") {
    if (!req.code || !req.codeVerifier || !req.redirectUri) {
      throw new OAuthError("invalid_request", "code, code_verifier and redirect_uri are required.");
    }
    const row = db.select().from(oauthCodes).where(eq(oauthCodes.codeHash, sha256(req.code))).get();
    if (!row) throw new OAuthError("invalid_grant", "Unknown or already used code.");
    db.delete(oauthCodes).where(eq(oauthCodes.codeHash, row.codeHash)).run(); // one use, success or not
    const grant = db.select().from(oauthGrants).where(eq(oauthGrants.id, row.grantId)).get();
    if (!grant || grant.clientId !== req.clientId) throw new OAuthError("invalid_grant", "Code was issued to another client.");
    if (row.expiresAt.getTime() < Date.now()) throw new OAuthError("invalid_grant", "Code expired.");
    if (row.redirectUri !== req.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri does not match.");
    if (req.resource && req.resource !== row.resource) throw new OAuthError("invalid_target", "resource does not match.");
    if (!VERIFIER.test(req.codeVerifier)) throw new OAuthError("invalid_grant", "Malformed code_verifier.");
    const challenge = createHash("sha256").update(req.codeVerifier).digest("base64url");
    if (challenge !== row.codeChallenge) throw new OAuthError("invalid_grant", "PKCE verification failed.");
    return issueTokens(grant, row.resource);
  }

  if (req.grantType === "refresh_token") {
    if (!req.refreshToken) throw new OAuthError("invalid_request", "refresh_token is required.");
    const row = db.select().from(oauthTokens).where(eq(oauthTokens.tokenHash, sha256(req.refreshToken))).get();
    if (!row || row.kind !== "refresh" || row.expiresAt.getTime() < Date.now()) {
      throw new OAuthError("invalid_grant", "Refresh token is invalid or expired.");
    }
    const grant = db.select().from(oauthGrants).where(eq(oauthGrants.id, row.grantId)).get();
    if (!grant || grant.clientId !== req.clientId) throw new OAuthError("invalid_grant", "Refresh token was issued to another client.");
    if (req.resource && req.resource !== row.resource) throw new OAuthError("invalid_target", "resource does not match.");
    db.delete(oauthTokens).where(eq(oauthTokens.tokenHash, row.tokenHash)).run(); // rotate
    return issueTokens(grant, row.resource);
  }

  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** Checks a presented OAuth access token; returns its grant, or null. */
export function verifyAccessToken(token: string): OAuthGrant | null {
  if (!token.startsWith("fvat_") || token.length > 200) return null;
  const db = getDb();
  const row = db
    .select()
    .from(oauthTokens)
    .where(and(eq(oauthTokens.tokenHash, sha256(token)), eq(oauthTokens.kind, "access")))
    .get();
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  const grant = db.select().from(oauthGrants).where(eq(oauthGrants.id, row.grantId)).get();
  if (!grant) return null;
  const now = new Date();
  if (!grant.lastUsedAt || now.getTime() - grant.lastUsedAt.getTime() > 60_000) {
    db.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, grant.id)).run();
  }
  return grant;
}

export function listGrants(): OAuthGrant[] {
  return getDb().select().from(oauthGrants).orderBy(desc(oauthGrants.createdAt)).all();
}

/** Disconnects an approved app: its codes and tokens go with it. */
export function revokeGrant(id: string): void {
  getDb().delete(oauthGrants).where(eq(oauthGrants.id, id)).run();
}
