import type { Metadata } from "next";
import { DatabaseBackup, Download, LoaderCircle } from "lucide-react";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { createSiteBackup, deleteSiteBackup } from "@/lib/actions/admin";
import { backupContents, backupJob, diskUsage, listBackups } from "@/lib/backups";
import { formatBytes, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Backups" };
export const dynamic = "force-dynamic";

const KIND = {
  full: { label: "Full backup", color: "green" },
  update: { label: "Before an update", color: "gray" },
  other: { label: "Backup", color: "gray" },
} as const;

export default async function BackupsPage() {
  const [backups, usage] = await Promise.all([listBackups(), diskUsage()]);
  const contents = backupContents();
  const job = backupJob();
  const running = Boolean(job?.running);
  const lowSpace = usage.freeBytes !== null && usage.freeBytes < usage.dataBytes * 1.2;

  const items: [number, string, string][] = [
    [contents.projects, "project", "projects"],
    [contents.sharedPackages, "shared package", "shared packages"],
    [contents.codeUploads, "code upload (public and dev)", "code uploads (public and dev)"],
    [contents.releases, "release", "releases"],
    [contents.releaseFiles, "release file", "release files"],
    [contents.media, "image or video", "images and videos"],
    [contents.issues, "issue", "issues"],
    [contents.fixSuggestions, "fix suggestion", "fix suggestions"],
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <DatabaseBackup className="size-7 text-accent" /> Backups
          </span>
        }
        description="Pack the whole site into one file and download it: every project, all code, releases, media, issues and settings."
      />

      <section className="card space-y-5 p-6">
        <h2 className="section-title">Create a backup</h2>
        <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
          {items.map(([n, one, many]) => (
            <li key={many} className="flex items-baseline gap-2">
              <span className="font-semibold tabular-nums">{n}</span>
              <span className="text-muted">{n === 1 ? one : many}</span>
            </li>
          ))}
          <li className="flex items-baseline gap-2">
            <span className="font-semibold tabular-nums">{formatBytes(usage.dataBytes)}</span>
            <span className="text-muted">of data, before compression</span>
          </li>
        </ul>
        <p className="text-sm text-muted">
          Also included: AI agent tokens, connected apps and site settings. Not included: <code>.env</code> (your admin
          password and session secret), so keep your own copy of it.
        </p>
        {lowSpace && (
          <Alert>
            Only {formatBytes(usage.freeBytes ?? 0)} free on the server. The backup is written there before you download
            it, so it may not fit. Delete old backups below first.
          </Alert>
        )}
        {job?.error && !running && <Alert tone="red">The last backup failed: {job.error}</Alert>}
        {running ? (
          <p className="flex items-center gap-2 text-sm">
            <LoaderCircle className="size-4 animate-spin text-accent" />
            Creating {job?.name}… started {formatDateTime(job?.startedAt)}. This page updates by itself.
            <AutoRefresh />
          </p>
        ) : (
          <ActionForm action={createSiteBackup}>
            <SubmitButton pendingText="Starting…">
              <DatabaseBackup className="size-4" /> Create backup
            </SubmitButton>
          </ActionForm>
        )}
      </section>

      <section className="card space-y-4 p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section-title">Backups on the server</h2>
          {usage.freeBytes !== null && (
            <span className="text-sm text-muted">{formatBytes(usage.freeBytes)} free</span>
          )}
        </div>
        {backups.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {backups.map((b) => (
              <li key={b.name} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="truncate font-mono text-sm">{b.name}</p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Badge color={KIND[b.kind].color}>{KIND[b.kind].label}</Badge>
                    {formatDateTime(b.createdAt)} · {formatBytes(b.size)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <a href={`/api/admin/backups/${encodeURIComponent(b.name)}`} download className="btn">
                    <Download className="size-4" /> Download
                  </a>
                  <form action={deleteSiteBackup.bind(null, b.name)}>
                    <ConfirmButton message={`Delete ${b.name} from the server?`}>Delete</ConfirmButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-muted">
          Backups are kept on the server in <code>data-backups/</code> until you delete them. Download them to keep a copy
          somewhere else. <code>pnpm update-server</code> also makes one before each update and keeps the last 10. Each
          file has a <code>RESTORE.txt</code> with the steps to put it back.
        </p>
      </section>
    </div>
  );
}
