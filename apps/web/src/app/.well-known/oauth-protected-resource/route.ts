import { OAUTH_SCOPES } from "@foundry/mcp";
import { OAUTH_CORS, oauthJson, oauthUrls } from "@/lib/oauth-config";

/** RFC 9728 protected resource metadata for the MCP endpoint. */
export function GET(request: Request) {
  const urls = oauthUrls(request.headers);
  return oauthJson({
    resource: urls.resource,
    authorization_servers: [urls.issuer],
    scopes_supported: Object.keys(OAUTH_SCOPES),
    bearer_methods_supported: ["header"],
    resource_name: "Modules for Virtual Tabletops",
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}
