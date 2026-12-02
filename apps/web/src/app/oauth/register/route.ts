import { OAuthError, registerClient } from "@foundry/mcp";
import { OAUTH_CORS, oauthJson } from "@/lib/oauth-config";
import { rateLimit } from "@/lib/rate-limit";

/** RFC 7591 Dynamic Client Registration ("Register automatically" in Claude). */
export async function POST(request: Request) {
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!rateLimit(`oauth-register:${ip}`, 30, 60 * 60_000)) {
    return oauthJson({ error: "slow_down", error_description: "Too many registrations." }, 429);
  }
  try {
    const body = await request.json().catch(() => {
      throw new OAuthError("invalid_client_metadata", "Expected a JSON body.");
    });
    return oauthJson(registerClient(body), 201);
  } catch (err) {
    if (err instanceof OAuthError) return oauthJson(err.toJSON(), err.status);
    throw err;
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}
