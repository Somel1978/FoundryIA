import { exchangeToken, OAuthError } from "@foundry/mcp";
import { OAUTH_CORS, oauthJson } from "@/lib/oauth-config";
import { rateLimit } from "@/lib/rate-limit";

/** Token endpoint: authorization_code (PKCE) and refresh_token grants. */
export async function POST(request: Request) {
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!rateLimit(`oauth-token:${ip}`, 120, 60_000)) {
    return oauthJson({ error: "slow_down", error_description: "Too many requests." }, 429);
  }
  const type = request.headers.get("content-type") ?? "";
  let params: URLSearchParams;
  if (type.includes("application/x-www-form-urlencoded")) params = new URLSearchParams(await request.text());
  else if (type.includes("application/json")) params = new URLSearchParams((await request.json().catch(() => ({}))) as Record<string, string>);
  else return oauthJson({ error: "invalid_request", error_description: "Use application/x-www-form-urlencoded." }, 400);

  // Public clients may also send client_id via HTTP Basic (with an empty secret).
  let clientId = params.get("client_id") ?? "";
  const basic = request.headers.get("authorization")?.match(/^Basic\s+(.+)$/i)?.[1];
  if (!clientId && basic) clientId = decodeURIComponent(Buffer.from(basic, "base64").toString().split(":")[0] ?? "");

  try {
    return oauthJson(
      exchangeToken({
        grantType: params.get("grant_type") ?? "",
        clientId,
        code: params.get("code") ?? undefined,
        redirectUri: params.get("redirect_uri") ?? undefined,
        codeVerifier: params.get("code_verifier") ?? undefined,
        refreshToken: params.get("refresh_token") ?? undefined,
        resource: params.get("resource") ?? undefined,
      }),
    );
  } catch (err) {
    if (err instanceof OAuthError) return oauthJson(err.toJSON(), err.status);
    throw err;
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}
