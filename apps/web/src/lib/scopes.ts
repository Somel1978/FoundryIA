import type { ApiTokenScope } from "@foundry/db";
import type { Tone } from "@/components/ui";

/** Access levels for tokens and sign-in approvals, as shown in the UI. */
export const SCOPE_OPTIONS: { value: ApiTokenScope; title: string; hint: string; tone: Tone }[] = [
  { value: "public", title: "Public projects only", hint: "Public projects, their live code and published releases.", tone: "green" },
  { value: "all", title: "All projects", hint: "Also private projects, older code uploads and draft releases.", tone: "amber" },
  {
    value: "dev",
    title: "All projects + dev code",
    hint: "Everything above plus each project's private dev code (harnesses, tooling). For your own agents only.",
    tone: "red",
  },
];

export function scopeMeta(scope: ApiTokenScope) {
  return SCOPE_OPTIONS.find((o) => o.value === scope) ?? SCOPE_OPTIONS[0]!;
}

/** Parses a scope from a form value, defaulting to the narrowest. */
export function parseScope(value: unknown): ApiTokenScope {
  return SCOPE_OPTIONS.some((o) => o.value === value) ? (value as ApiTokenScope) : "public";
}
