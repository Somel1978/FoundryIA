import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

const tmp = mkdtempSync(path.join(tmpdir(), "foundry-oauth-"));
process.env.DATA_DIR = tmp;
const mcp = await import("./index");
after(() => rmSync(tmp, { recursive: true, force: true }));

const RESOURCE = "https://code.example.com/api/mcp";
const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function approvedCode(redirectUri = "https://claude.ai/api/mcp/auth_callback", scope: "public" | "all" = "public") {
  const reg = mcp.registerClient({ client_name: "Claude", redirect_uris: [redirectUri] });
  const client = await mcp.resolveClient(reg.client_id);
  const { verifier, challenge } = pkce();
  const code = mcp.approveAuthorization({ client, redirectUri, codeChallenge: challenge, scope, resource: RESOURCE });
  return { clientId: reg.client_id, code, verifier, redirectUri };
}

describe("redirect addresses", () => {
  test("https anywhere, http only to this computer", () => {
    assert.equal(mcp.isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback"), true);
    assert.equal(mcp.isAllowedRedirectUri("http://localhost:3118/callback"), true);
    assert.equal(mcp.isAllowedRedirectUri("http://evil.example.com/cb"), false);
    assert.equal(mcp.isAllowedRedirectUri("javascript:alert(1)"), false);
  });
  test("loopback ports may differ; everything else must match exactly", () => {
    const reg = ["http://localhost:1/callback", "https://claude.ai/api/mcp/auth_callback"];
    assert.equal(mcp.redirectUriMatches(reg, "http://127.0.0.1:54321/callback"), true);
    assert.equal(mcp.redirectUriMatches(reg, "http://localhost:5/other"), false);
    assert.equal(mcp.redirectUriMatches(reg, "https://claude.ai/api/mcp/auth_callback"), true);
    assert.equal(mcp.redirectUriMatches(reg, "https://claude.ai/api/mcp/auth_callback/x"), false);
  });
});

describe("registration", () => {
  test("registers public clients and rejects bad redirects", () => {
    const r = mcp.registerClient({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
    assert.match(r.client_id, /^dcr_/);
    assert.equal(r.token_endpoint_auth_method, "none");
    assert.throws(() => mcp.registerClient({ redirect_uris: ["http://evil.example.com/cb"] }), /not allowed/);
    assert.throws(() => mcp.registerClient({ redirect_uris: [] }), mcp.OAuthError);
  });

  test("client metadata documents must describe themselves", async () => {
    const url = "https://claude.ai/oauth/client.json";
    const good = async () => ({ client_id: url, client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
    const client = await mcp.resolveClient(url, good);
    assert.equal(client.kind, "cimd");
    assert.equal(client.name, "Claude");
    const other = "https://example.org/client.json";
    await assert.rejects(mcp.resolveClient(other, async () => ({ client_id: "https://elsewhere/x", redirect_uris: ["https://a/b"] })), /does not match/);
    await assert.rejects(mcp.resolveClient("unknown-id"), /Unknown client/);
  });

  test("the real fetcher refuses non-https and private hosts", async () => {
    await assert.rejects(mcp.fetchClientMetadata("http://claude.ai/x.json"), /https/);
    await assert.rejects(mcp.fetchClientMetadata("https://127.0.0.1/x.json"), /public host/);
    await assert.rejects(mcp.fetchClientMetadata("https://localhost/x.json"), /public host/);
  });
});

describe("authorization code + PKCE", () => {
  test("issues tokens once, with the approved scope", async () => {
    const a = await approvedCode(undefined, "all");
    const tokens = mcp.exchangeToken({ grantType: "authorization_code", clientId: a.clientId, code: a.code, codeVerifier: a.verifier, redirectUri: a.redirectUri, resource: RESOURCE });
    assert.match(tokens.access_token, /^fvat_/);
    assert.equal(tokens.scope, "mcp:all");
    assert.equal(mcp.verifyAccessToken(tokens.access_token)?.scope, "all");
    assert.throws(() => mcp.exchangeToken({ grantType: "authorization_code", clientId: a.clientId, code: a.code, codeVerifier: a.verifier, redirectUri: a.redirectUri }), /already used/);
  });

  test("rejects wrong verifier, wrong client, wrong redirect and wrong resource", async () => {
    type Approved = Awaited<ReturnType<typeof approvedCode>>;
    type Req = Parameters<typeof mcp.exchangeToken>[0];
    const base = (a: Approved): Req => ({ grantType: "authorization_code", clientId: a.clientId, code: a.code, codeVerifier: a.verifier, redirectUri: a.redirectUri });
    const cases: [(a: Approved) => Req, RegExp][] = [
      [(a) => ({ ...base(a), codeVerifier: pkce().verifier }), /PKCE/],
      [(a) => ({ ...base(a), clientId: "dcr_other" }), /another client/],
      [(a) => ({ ...base(a), redirectUri: "https://claude.ai/other" }), /redirect_uri/],
      [(a) => ({ ...base(a), resource: "https://evil/api/mcp" }), /resource/],
    ];
    for (const [make, re] of cases) {
      const a = await approvedCode();
      assert.throws(() => mcp.exchangeToken(make(a)), re);
    }
  });

  test("refresh tokens rotate; revoking disconnects", async () => {
    const a = await approvedCode();
    const first = mcp.exchangeToken({ grantType: "authorization_code", clientId: a.clientId, code: a.code, codeVerifier: a.verifier, redirectUri: a.redirectUri });
    const second = mcp.exchangeToken({ grantType: "refresh_token", clientId: a.clientId, refreshToken: first.refresh_token });
    assert.notEqual(second.refresh_token, first.refresh_token);
    assert.throws(() => mcp.exchangeToken({ grantType: "refresh_token", clientId: a.clientId, refreshToken: first.refresh_token }), (e: unknown) => e instanceof mcp.OAuthError && e.error === "invalid_grant");
    assert.ok(mcp.verifyAccessToken(second.access_token));
    const grant = mcp.listGrants().find((g) => g.clientId === a.clientId)!;
    mcp.revokeGrant(grant.id);
    assert.equal(mcp.verifyAccessToken(second.access_token), null);
    assert.throws(() => mcp.exchangeToken({ grantType: "refresh_token", clientId: a.clientId, refreshToken: second.refresh_token }), /invalid/);
  });

  test("unknown grant types and garbage tokens are refused", () => {
    assert.throws(() => mcp.exchangeToken({ grantType: "client_credentials", clientId: "x" }), /unsupported|Use authorization_code/);
    assert.equal(mcp.verifyAccessToken("fvat_nope"), null);
    assert.equal(mcp.verifyAccessToken("fvtt_api_token_not_oauth"), null);
  });
});

describe("public access setting", () => {
  test("is off by default and can be toggled", () => {
    assert.equal(mcp.isPublicAccessEnabled(), false);
    mcp.setPublicAccess(true);
    assert.equal(mcp.isPublicAccessEnabled(), true);
    mcp.setPublicAccess(false);
    assert.equal(mcp.isPublicAccessEnabled(), false);
  });
});
