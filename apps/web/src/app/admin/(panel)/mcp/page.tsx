import type { Metadata } from "next";
import { headers } from "next/headers";
import { Bot, FileSearch, FolderTree, Globe, Image as ImageIcon, KeyRound, Lock, Package, PlugZap, Search } from "lucide-react";
import { isPublicAccessEnabled, listApiTokens, listGrants } from "@foundry/mcp";
import { ConfirmButton, SubmitButton } from "@/components/action-form";
import { CopyField } from "@/components/copy-field";
import { McpTokenCreator } from "@/components/mcp-token-creator";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { disconnectOAuthApp, revokeMcpToken, setMcpPublicAccess } from "@/lib/actions/admin";
import { formatDateTime } from "@/lib/format";
import { configuredPublicUrl } from "@/lib/config";
import { publicOrigin } from "@/lib/foundry";
import { scopeMeta } from "@/lib/scopes";

export const metadata: Metadata = { title: "AI agents (MCP)" };

const TOOLS = [
  { icon: FolderTree, name: "list_projects · get_project · list_files", text: "Projects, snapshots, releases, files and media." },
  { icon: FileSearch, name: "read_file", text: "Any source file, line-numbered, in pages of 2,000 lines." },
  { icon: Search, name: "search_code", text: "Text or regex search across one or all projects." },
  { icon: Package, name: "list_zip_contents · read_release_file", text: "Uploaded release files, including files inside zips." },
  { icon: ImageIcon, name: "view_image", text: "Gallery images, so agents can see screenshots." },
  { icon: Lock, name: 'code: "dev"', text: "Private dev code (harnesses, tooling): needs access level “All projects + dev code”." },
];

export default async function McpAdminPage() {
  const endpoint = `${publicOrigin(await headers())}/api/mcp`;
  const tokens = listApiTokens();
  const grants = listGrants();
  const publicAccess = isPublicAccessEnabled();

  return (
    <div className="space-y-8">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Bot className="size-7 text-accent" /> AI agents (MCP)
          </span>
        }
        description="Let Claude and other AI agents read your projects' code and uploaded files through the Model Context Protocol. Read-only."
      />

      <section className="card space-y-4 p-6">
        <h2 className="section-title">Endpoint</h2>
        <CopyField value={endpoint} ariaLabel="MCP endpoint" />
        {!configuredPublicUrl() && (
          <Alert>
            This address comes from how you&apos;re browsing right now. Agents connect over the internet, so set{" "}
            <code>PUBLIC_URL</code> in .env (e.g. https://code.example.com) and restart. The endpoint and setup commands
            then always use your public address.
          </Alert>
        )}
        <p className="text-sm text-muted">
          Streamable HTTP. Agents send <code>Authorization: Bearer &lt;token&gt;</code>. Create a token below to get
          ready-to-paste setup commands.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {TOOLS.map(({ icon: Icon, name, text }) => (
            <div key={name} className="flex gap-3 rounded-xl border border-border p-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-accent" />
              <div>
                <p className="font-mono text-xs">{name}</p>
                <p className="text-sm text-muted">{text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="section-title">Add to Claude (Settings → Connectors → Add custom connector)</h2>
        <p className="text-sm text-muted">
          Use <span className="font-mono text-fg">{endpoint}</span> as the URL, then pick one:
        </p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted">
          <li>
            <strong className="text-fg">Sign in (OAuth).</strong> Choose a sign-in option (&ldquo;Use Claude&apos;s published
            identity&rdquo; or &ldquo;Register automatically&rdquo;). When you connect, you&apos;ll sign in here and choose
            what it may read. Approved apps appear under Connected apps below.
          </li>
          <li>
            <strong className="text-fg">Request headers.</strong> Choose &ldquo;No sign-in&rdquo;, add the header{" "}
            <code>authorization</code> with the value <code>Bearer fvtt_…</code> from a token created below. It&apos;s
            shared by your whole Claude organization.
          </li>
          <li>
            <strong className="text-fg">No sign-in.</strong> Only works when public access (below) is on, and reads public
            projects only.
          </li>
        </ol>
      </section>

      <section className="card space-y-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="section-title flex items-center gap-2">
            <Globe className="size-5 text-accent" /> Public access without sign-in
          </h2>
          {publicAccess ? <Badge color="green">On</Badge> : <Badge color="gray">Off</Badge>}
        </div>
        <p className="text-sm text-muted">
          When on, agents with no token or sign-in can read <strong className="text-fg">public projects only</strong> —
          the same things anyone sees on the website. A fallback if a token or sign-in stops working. Private projects
          always need a token or sign-in.
        </p>
        <form action={setMcpPublicAccess.bind(null, !publicAccess)}>
          <SubmitButton className={publicAccess ? "btn" : "btn btn-primary"}>
            {publicAccess ? "Turn off" : "Turn on"}
          </SubmitButton>
        </form>
      </section>

      <section className="card p-6">
        <h2 className="section-title mb-4 flex items-center gap-2">
          <PlugZap className="size-5 text-accent" /> Connected apps (sign-in)
        </h2>
        {grants.length === 0 ? (
          <p className="text-sm text-muted">No apps connected with sign-in yet.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <PlugZap className="size-4 text-muted" />
                <span className="font-medium">{g.clientName}</span>
                <span className="font-mono text-xs text-muted">{g.redirectHost}</span>
                <Badge color={scopeMeta(g.scope).tone}>{scopeMeta(g.scope).title}</Badge>
                <span className="ml-auto text-xs text-muted">
                  Approved {formatDateTime(g.createdAt)} · {g.lastUsedAt ? `last used ${formatDateTime(g.lastUsedAt)}` : "never used"}
                </span>
                <form action={disconnectOAuthApp.bind(null, g.id)}>
                  <ConfirmButton message={`Disconnect "${g.clientName}"? It loses access immediately.`} className="btn btn-sm btn-danger">
                    Disconnect
                  </ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-6">
        <h2 className="section-title mb-4">Create a token</h2>
        <McpTokenCreator endpoint={endpoint} />
      </section>

      <section className="card p-6">
        <h2 className="section-title mb-4">Tokens</h2>
        {tokens.length === 0 ? (
          <p className="text-sm text-muted">No tokens yet.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {tokens.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <KeyRound className="size-4 text-muted" />
                <span className="font-medium">{t.name}</span>
                <span className="font-mono text-xs text-muted">{t.tokenPrefix}…</span>
                <Badge color={scopeMeta(t.scope).tone}>{scopeMeta(t.scope).title}</Badge>
                <span className="ml-auto text-xs text-muted">
                  Created {formatDateTime(t.createdAt)} · {t.lastUsedAt ? `last used ${formatDateTime(t.lastUsedAt)}` : "never used"}
                </span>
                <form action={revokeMcpToken.bind(null, t.id)}>
                  <ConfirmButton message={`Revoke "${t.name}"? Agents using it lose access immediately.`} className="btn btn-sm btn-danger">
                    Revoke
                  </ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
