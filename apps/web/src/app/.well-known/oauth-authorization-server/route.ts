import { OAUTH_SCOPES } from "@foundry/mcp";
import { OAUTH_CORS, oauthJson, oauthUrls } from "@/lib/oauth-config";

/** RFC 8414 authorization server metadata. */
export function GET(request: Request) {
  const urls = oauthUrls(request.headers);
  return oauthJson({
    issuer: urls.issuer,
    authorization_endpoint: urls.authorizationEndpoint,
    token_endpoint: urls.tokenEndpoint,
    registration_endpoint: urls.registrationEndpoint,
    scopes_supported: Object.keys(OAUTH_SCOPES),
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS });
}
