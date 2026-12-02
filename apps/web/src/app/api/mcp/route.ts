import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { ApiTokenScope } from "@foundry/db";
import { createFoundryMcpServer, isPublicAccessEnabled, verifyAccessToken, verifyApiToken } from "@foundry/mcp";
import { publicOrigin } from "@/lib/foundry";
import { devDownloadUrl } from "@/lib/dev-download";
import { oauthUrls } from "@/lib/oauth-config";
import { rateLimit } from "@/lib/rate-limit";

/**
 * MCP endpoint (Streamable HTTP, stateless) for AI agents: read-only access
 * to projects, code and uploaded files. Callers authenticate with
 *  - an access token from Admin → AI agents (MCP) (`Authorization: Bearer fvtt_…`),
 *  - an OAuth access token (Claude connectors' "Sign in"), or
 *  - nothing, when "public access without sign-in" is on (public projects only).
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

function withHeaders(res: Response, extra: Record<string, string> = {}): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries({ ...CORS, "Cache-Control": "no-store", ...extra })) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function jsonRpcError(status: number, message: string, extra: Record<string, string> = {}): Response {
  return withHeaders(
    Response.json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }, { status }),
    extra,
  );
}

/** Who is calling and what they may read; null → 401. */
function authenticate(request: Request): { scope: ApiTokenScope; rateKey: string } | null {
  const header = request.headers.get("authorization");
  if (header) {
    const token = header.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
    const apiToken = verifyApiToken(token);
    if (apiToken) return { scope: apiToken.scope, rateKey: `token:${apiToken.id}` };
    const grant = verifyAccessToken(token);
    if (grant) return { scope: grant.scope, rateKey: `grant:${grant.id}` };
    return null; // a wrong credential is an error even when public access is on
  }
  if (isPublicAccessEnabled()) {
    const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    return { scope: "public", rateKey: `anon:${ip}` };
  }
  return null;
}

async function handle(request: Request): Promise<Response> {
  const caller = authenticate(request);
  if (!caller) {
    // Tells OAuth clients (Claude connectors) where to start signing in.
    const { protectedResourceMetadata } = oauthUrls(request.headers);
    return jsonRpcError(401, "Sign in, or send an access token from Admin → AI agents (MCP).", {
      "WWW-Authenticate": `Bearer resource_metadata="${protectedResourceMetadata}"`,
    });
  }
  if (!rateLimit(`mcp:${caller.rateKey}`, caller.rateKey.startsWith("anon:") ? 120 : 300, 60_000)) {
    return jsonRpcError(429, "Too many requests; slow down.", { "Retry-After": "60" });
  }

  const origin = publicOrigin(request.headers);
  const server = createFoundryMcpServer({
    scope: caller.scope,
    origin,
    downloadUrl: (snapshotId, name) => devDownloadUrl(origin, snapshotId, name),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: every request stands alone
    enableJsonResponse: true, // plain JSON replies travel well through Cloudflare
  });
  await server.connect(transport);
  return withHeaders(await transport.handleRequest(request));
}

export const POST = handle;

/**
 * Stateless server: no standalone SSE stream (GET) and no sessions to end
 * (DELETE). 405 tells clients to carry on with plain POST requests.
 */
function methodNotAllowed(): Response {
  return withHeaders(
    Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }, { status: 405 }),
    { Allow: "POST, OPTIONS" },
  );
}

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS });
}
