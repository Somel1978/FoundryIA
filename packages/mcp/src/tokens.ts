import { createHash, randomBytes } from "node:crypto";
import { apiTokens, desc, eq, getDb, type ApiToken, type ApiTokenScope } from "@foundry/db";

const TOKEN_PREFIX = "fvtt_";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a token. The plain token is returned once and never stored. */
export function createApiToken(name: string, scope: ApiTokenScope): { token: string; record: ApiToken } {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const record = getDb()
    .insert(apiTokens)
    .values({ name, scope, tokenHash: hashToken(token), tokenPrefix: token.slice(0, TOKEN_PREFIX.length + 6) })
    .returning()
    .get();
  return { token, record };
}

/** Looks up a presented token; records when it was last used (at most once a minute). */
export function verifyApiToken(token: string): ApiToken | null {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
  const db = getDb();
  const record = db.select().from(apiTokens).where(eq(apiTokens.tokenHash, hashToken(token))).get();
  if (!record) return null;
  const now = new Date();
  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() > 60_000) {
    db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, record.id)).run();
  }
  return record;
}

export function listApiTokens(): ApiToken[] {
  return getDb().select().from(apiTokens).orderBy(desc(apiTokens.createdAt)).all();
}

export function deleteApiToken(id: string): void {
  getDb().delete(apiTokens).where(eq(apiTokens.id, id)).run();
}
