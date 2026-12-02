"use client";

import { KeyRound, TriangleAlert } from "lucide-react";
import { useActionState } from "react";
import { createMcpToken, type TokenFormState } from "@/lib/actions/admin";
import { CopyField } from "./copy-field";

function Snippet({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="label">{label}</p>
      <CopyField value={value} ariaLabel={label} />
    </div>
  );
}

export function McpTokenCreator({ endpoint }: { endpoint: string }) {
  const [state, action, pending] = useActionState<TokenFormState, FormData>(createMcpToken, undefined);

  return (
    <div className="space-y-5">
      <form action={action} className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label className="label" htmlFor="token-name">Name</label>
          <input id="token-name" name="name" className="input" placeholder="e.g. Claude Code on my laptop" maxLength={100} required />
        </div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <KeyRound className="size-4" /> {pending ? "Creating…" : "Create token"}
        </button>
        <fieldset className="sm:col-span-2">
          <legend className="label">Can read</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["public", "Public projects only", "What any visitor can see: public projects, their live code and published releases."],
                ["all", "All projects", "Also private projects, older code uploads and draft releases. For your own agents only."],
              ] as const
            ).map(([value, title, hint]) => (
              <label
                key={value}
                className="flex cursor-pointer gap-3 rounded-lg border border-border p-3 transition has-checked:border-accent has-checked:bg-accent/10"
              >
                <input type="radio" name="scope" value={value} defaultChecked={value === "public"} className="mt-1" />
                <span>
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="block text-xs text-muted">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}

      {state?.token && (
        <div className="space-y-4 rounded-xl border border-accent/30 bg-accent/5 p-4">
          <p className="flex items-start gap-2 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <span>
              Token for <strong>{state.name}</strong> created. <strong>Copy it now — it won&apos;t be shown again.</strong>
            </span>
          </p>
          <Snippet label="Token" value={state.token} />
          <Snippet
            label="Claude Code (run in a terminal)"
            value={`claude mcp add --transport http foundryvttai ${endpoint} --header "Authorization: Bearer ${state.token}"`}
          />
          <Snippet
            label="Other agents (.mcp.json / mcpServers config)"
            value={JSON.stringify({
              mcpServers: { foundryvttai: { type: "http", url: endpoint, headers: { Authorization: `Bearer ${state.token}` } } },
            })}
          />
        </div>
      )}
    </div>
  );
}
