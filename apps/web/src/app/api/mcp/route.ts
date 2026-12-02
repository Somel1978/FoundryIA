import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createFoundryMcpServer, verifyApiToken } from "@foundry/mcp";
import { publicOrigin } from "@/lib/foundry";
import { rateLimit } from "@/lib/rate-limit";

/**
 * MCP endpoint (Streamable HTTP, stateless) for AI agents: read-only access
 * to projects, code and uploaded files. Requires an access token created in
 * Admin → AI agents (MCP), sent as `Authorization: Bearer <token>`.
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

async function handle(request: Request): Promise<Response> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.match(/^Bearer\s+(\S+)$/i)?.[1];
  const record = token ? verifyApiToken(token) : null;
  if (!record) {
    return jsonRpcError(401, "Missing or invalid access token. Create one in Admin → AI agents (MCP).", {
      "WWW-Authenticate": 'Bearer realm="Modules for Virtual Tabletops MCP"',
    });
  }
  if (!rateLimit(`mcp:${record.id}`, 300, 60_000)) {
    return jsonRpcError(429, "Too many requests for this token; slow down.", { "Retry-After": "60" });
  }

  const server = createFoundryMcpServer({ scope: record.scope, origin: publicOrigin(request.headers) });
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
