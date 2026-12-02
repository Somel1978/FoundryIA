import { approveAuthorization } from "@foundry/mcp";
import { isAdmin } from "@/lib/auth";
import { checkAuthorize, readAuthorizeParams, redirectWith } from "@/lib/oauth-authorize";
import { oauthUrls } from "@/lib/oauth-config";
import { parseScope } from "@/lib/scopes";

/** The consent form posts here: approve → code to the app, cancel → access_denied. */
export async function POST(request: Request) {
  // Only our own consent page may submit (the admin cookie is SameSite=Lax too).
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || new URL(origin).host !== host) return new Response("Forbidden", { status: 403 });
  if (!(await isAdmin())) return new Response("Sign in as admin first.", { status: 401 });

  const form = await request.formData();
  const params = readAuthorizeParams(new URLSearchParams([...form.entries()].map(([k, v]) => [k, String(v)])));
  const urls = oauthUrls(request.headers);
  const checked = await checkAuthorize(params, urls.resource);
  if (checked.kind === "page-error") return new Response(checked.message, { status: 400 });
  if (checked.kind === "redirect-error") {
    return Response.redirect(redirectWith(checked.redirectUri, { error: checked.error, error_description: checked.description, state: checked.state }), 303);
  }

  if (form.get("decision") !== "approve") {
    return Response.redirect(redirectWith(checked.redirectUri, { error: "access_denied", state: checked.state, iss: urls.issuer }), 303);
  }
  const scope = parseScope(form.get("scope"));
  const code = approveAuthorization({
    client: checked.client,
    redirectUri: checked.redirectUri,
    codeChallenge: checked.codeChallenge,
    scope,
    resource: checked.resource,
  });
  return Response.redirect(redirectWith(checked.redirectUri, { code, state: checked.state, iss: urls.issuer }), 303);
}
