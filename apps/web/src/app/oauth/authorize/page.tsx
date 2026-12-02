import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Bot, ShieldAlert, ShieldCheck } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { isAdmin } from "@/lib/auth";
import { checkAuthorize, readAuthorizeParams, redirectWith } from "@/lib/oauth-authorize";
import { oauthUrls } from "@/lib/oauth-config";

export const metadata: Metadata = { title: "Connect an app", robots: { index: false } };

export default async function AuthorizePage({ searchParams }: PageProps<"/oauth/authorize">) {
  const raw = await searchParams;
  const params = readAuthorizeParams(raw);
  const { resource } = oauthUrls(await headers());
  const checked = await checkAuthorize(params, resource);

  if (checked.kind === "page-error") {
    return (
      <div className="card mx-auto mt-12 max-w-md p-8 text-center">
        <ShieldAlert className="mx-auto mb-3 size-10 text-red-500" />
        <h1 className="text-xl font-semibold">Can&apos;t connect this app</h1>
        <p className="mt-2 text-sm text-muted">{checked.message}</p>
      </div>
    );
  }
  if (checked.kind === "redirect-error") {
    redirect(redirectWith(checked.redirectUri, { error: checked.error, error_description: checked.description, state: checked.state }));
  }

  if (!(await isAdmin())) {
    const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string"));
    redirect(`/admin/login?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  }

  const returnHost = new URL(checked.redirectUri).host;
  const hidden = { ...params, scope: undefined };
  return (
    <div className="mx-auto mt-6 max-w-md sm:mt-12">
      <div className="mb-6 flex items-center justify-center gap-3">
        <LogoMark className="size-11" />
        <span className="text-2xl text-muted">↔</span>
        <span className="grid size-11 place-items-center rounded-xl bg-surface-2">
          <Bot className="size-6 text-accent" />
        </span>
      </div>
      <form method="post" action="/oauth/authorize/decision" className="card space-y-5 p-6 shadow-xl shadow-black/5">
        <div className="text-center">
          <h1 className="text-xl font-semibold">
            <span className="text-accent">{checked.client.name}</span> wants to read your projects
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            After you approve, you&apos;ll return to <strong className="font-mono text-fg">{returnHost}</strong>. Only
            approve if you started this connection.
          </p>
        </div>
        {Object.entries(hidden).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <fieldset>
          <legend className="label">It may read</legend>
          <div className="space-y-2">
            {(
              [
                ["public", "Public projects only", "Public projects, their live code and published releases."],
                ["all", "All projects", "Also private projects, older code uploads and draft releases."],
              ] as const
            ).map(([value, title, hint]) => (
              <label
                key={value}
                className="flex cursor-pointer gap-3 rounded-lg border border-border p-3 transition has-checked:border-accent has-checked:bg-accent/10"
              >
                <input type="radio" name="scope" value={value} defaultChecked={value === checked.requestedScope} className="mt-1" />
                <span>
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="block text-xs text-muted">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="flex items-start gap-2 text-xs text-muted">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
          Read-only. You can disconnect it any time in Admin → AI agents (MCP).
        </p>
        <div className="grid grid-cols-2 gap-3">
          <button type="submit" name="decision" value="deny" className="btn">
            Cancel
          </button>
          <button type="submit" name="decision" value="approve" className="btn btn-primary">
            Approve
          </button>
        </div>
      </form>
    </div>
  );
}
