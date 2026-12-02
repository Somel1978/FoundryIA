import { eq, getDb, settings } from "@foundry/db";

const PUBLIC_ACCESS = "mcp.public_access";

/** Whether agents without credentials may read public projects. Off by default. */
export function isPublicAccessEnabled(): boolean {
  return getDb().select().from(settings).where(eq(settings.key, PUBLIC_ACCESS)).get()?.value === "true";
}

export function setPublicAccess(enabled: boolean): void {
  getDb()
    .insert(settings)
    .values({ key: PUBLIC_ACCESS, value: String(enabled) })
    .onConflictDoUpdate({ target: settings.key, set: { value: String(enabled) } })
    .run();
}
