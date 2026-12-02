import "server-only";
import { publicOrigin } from "./foundry";

/** Stable addresses for the OAuth server, derived from PUBLIC_URL (or the request). */
export function oauthUrls(headers: Headers) {
  const issuer = publicOrigin(headers);
  return {
    issuer,
    resource: `${issuer}/api/mcp`,
    protectedResourceMetadata: `${issuer}/.well-known/oauth-protected-resource`,
    authorizationEndpoint: `${issuer}/oauth/authorize`,
    tokenEndpoint: `${issuer}/oauth/token`,
    registrationEndpoint: `${issuer}/oauth/register`,
  };
}

export const OAUTH_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version",
};

export function oauthJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { ...OAUTH_CORS, "Cache-Control": "no-store", Pragma: "no-cache" } });
}
