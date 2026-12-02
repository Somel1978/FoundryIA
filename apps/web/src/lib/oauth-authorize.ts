import "server-only";
import {
  clientRedirectUris,
  OAUTH_SCOPES,
  OAuthError,
  redirectUriMatches,
  resolveClient,
} from "@foundry/mcp";
import type { ApiTokenScope, OAuthClient } from "@foundry/db";

export interface AuthorizeParams {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  scope?: string;
  resource?: string;
}

export type CheckedAuthorize =
  /** Can't trust redirect_uri: show the error on our own page. */
  | { kind: "page-error"; message: string }
  /** Safe to report back to the client's redirect_uri. */
  | { kind: "redirect-error"; redirectUri: string; error: string; description: string; state?: string }
  | {
      kind: "ok";
      client: OAuthClient;
      redirectUri: string;
      codeChallenge: string;
      state?: string;
      requestedScope: ApiTokenScope;
      resource: string;
    };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function readAuthorizeParams(source: Record<string, string | string[] | undefined> | URLSearchParams): AuthorizeParams {
  const get = (k: string) => (source instanceof URLSearchParams ? (source.get(k) ?? undefined) : one(source[k]));
  return {
    response_type: get("response_type"),
    client_id: get("client_id"),
    redirect_uri: get("redirect_uri"),
    code_challenge: get("code_challenge"),
    code_challenge_method: get("code_challenge_method"),
    state: get("state"),
    scope: get("scope"),
    resource: get("resource"),
  };
}

/** Validates an authorization request (RFC 6749 §4.1.2.1 error handling). */
export async function checkAuthorize(p: AuthorizeParams, expectedResource: string): Promise<CheckedAuthorize> {
  if (!p.client_id) return { kind: "page-error", message: "The request has no client_id." };
  let client: OAuthClient;
  try {
    client = await resolveClient(p.client_id);
  } catch (err) {
    return { kind: "page-error", message: err instanceof OAuthError ? err.description : "The app could not be identified." };
  }
  if (!p.redirect_uri || !redirectUriMatches(clientRedirectUris(client), p.redirect_uri)) {
    return { kind: "page-error", message: "The app's return address doesn't match what it registered." };
  }
  const back = (error: string, description: string): CheckedAuthorize => ({
    kind: "redirect-error",
    redirectUri: p.redirect_uri!,
    error,
    description,
    state: p.state,
  });
  if (p.response_type !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
  if (!p.code_challenge || p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge)) {
    return back("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  }
  if (p.resource && p.resource.replace(/\/+$/, "") !== expectedResource) {
    return back("invalid_target", `This server's resource is ${expectedResource}.`);
  }
  const scopes = (p.scope ?? "").split(/\s+/).filter(Boolean);
  // Preselect the broadest scope the app asked for; the admin still chooses on the consent page.
  const requested = scopes.map((s) => OAUTH_SCOPES[s]);
  const requestedScope: ApiTokenScope = requested.includes("dev") ? "dev" : requested.includes("all") ? "all" : "public";
  return {
    kind: "ok",
    client,
    redirectUri: p.redirect_uri,
    codeChallenge: p.code_challenge,
    state: p.state,
    requestedScope,
    resource: expectedResource,
  };
}

/** The client's redirect_uri with OAuth response parameters added. */
export function redirectWith(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  return url.toString();
}
