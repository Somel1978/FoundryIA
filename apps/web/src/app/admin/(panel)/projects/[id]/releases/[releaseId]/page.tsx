import Link from "next/link";
import { headers } from "next/headers";
import { CircleCheck, Dices, TriangleAlert } from "lucide-react";
import { CopyField } from "@/components/copy-field";
import { notFound } from "next/navigation";
import { and, eq, getDb, releases } from "@foundry/db";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/action-form";
import { Alert, Badge } from "@/components/ui";
import { AssetUploader } from "@/components/uploaders";
import {
  deleteRelease,
  removeFoundryPackage,
  removeReleaseAsset,
  setReleasePublished,
  updateRelease,
  useAsFoundryPackage,
} from "@/lib/actions/admin";
import { configuredPublicUrl, MAX_UPLOAD_BYTES } from "@/lib/config";
import {
  compatibilityLabel,
  liveFoundryRelease,
  packageWarnings,
  packageZipUrl,
  parseStoredManifest,
  publicOrigin,
  stableManifestUrl,
  versionManifestUrl,
} from "@/lib/foundry";
import { downloadsLabel, formatBytes, formatDate } from "@/lib/format";
import { getProjectById } from "@/lib/projects";

export default async function AdminReleasePage({ params }: PageProps<"/admin/projects/[id]/releases/[releaseId]">) {
  const { id, releaseId } = await params;
  const project = getProjectById(id);
  const release = getDb().query.releases.findFirst({
    where: and(eq(releases.id, releaseId), eq(releases.projectId, project.id)),
    with: { assets: true },
  }).sync();
  if (!release) notFound();
  const manifest = parseStoredManifest(release);
  const warnings = packageWarnings(project, release);
  const origin = publicOrigin(await headers());
  const isLive = liveFoundryRelease(project.id)?.id === release.id;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href={`/admin/projects/${project.id}/releases`} className="link text-sm">
            ← Releases
          </Link>
          <Badge color="blue">{release.tag}</Badge>
          {release.published ? (
            <Badge color="green">Published {formatDate(release.publishedAt)}</Badge>
          ) : (
            <Badge color="amber">Draft</Badge>
          )}
        </div>
        <div className="flex gap-2">
          <form action={setReleasePublished.bind(null, release.id, !release.published)}>
            <SubmitButton className={release.published ? "btn" : "btn btn-primary"}>
              {release.published ? "Unpublish" : "Publish"}
            </SubmitButton>
          </form>
          <form action={deleteRelease.bind(null, release.id)}>
            <ConfirmButton message="Delete this release and all its files?">Delete</ConfirmButton>
          </form>
        </div>
      </div>
      {release.published && project.visibility !== "public" && (
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          This release is published, but the project is private, so visitors can&apos;t see it yet.
        </p>
      )}

      <section className="card p-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="font-semibold">Files</h2>
          <span className="text-sm text-muted">
            {downloadsLabel(release.assets.reduce((sum, a) => sum + a.downloadCount, 0))} in total
          </span>
        </div>
        {release.assets.length > 0 && (
          <ul className="mb-4 divide-y divide-border overflow-hidden rounded-xl border border-border">
            {release.assets.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <a href={`/downloads/${a.id}`} className="link flex-1 truncate font-mono">
                  {a.filename}
                </a>
                {a.id === release.packageAssetId ? (
                  <Badge color="violet">
                    <Dices className="size-3" /> Foundry module
                  </Badge>
                ) : (
                  /\.zip$/i.test(a.filename) && (
                    <ActionForm action={useAsFoundryPackage.bind(null, release.id, a.id)} className="flex items-center gap-2 [&>p]:mb-0 [&>p]:py-1 [&>p]:text-xs">
                      <SubmitButton className="btn btn-sm" pendingText="Reading…">
                        Use as Foundry module
                      </SubmitButton>
                    </ActionForm>
                  )
                )}
                <span className="text-xs text-muted">
                  {formatBytes(a.size)} · {downloadsLabel(a.downloadCount)}
                </span>
                <form action={removeReleaseAsset.bind(null, a.id)}>
                  <ConfirmButton message={`Delete ${a.filename}?`} className="btn btn-danger px-2 py-1 text-xs">
                    Remove
                  </ConfirmButton>
                </form>
              </li>
            ))}
          </ul>
        )}
        <AssetUploader releaseId={release.id} maxBytes={MAX_UPLOAD_BYTES} />
      </section>

      <section className="card p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-semibold">
            <Dices className="size-5 text-accent" /> Foundry VTT module
          </h2>
          {manifest && (
            <div className="flex items-center gap-2">
              {isLive ? (
                <Badge color="green">
                  <CircleCheck className="size-3" /> Live — served to installs & updates
                </Badge>
              ) : (
                <Badge color="gray">{release.published ? "Not the highest version" : "Publish to make it live"}</Badge>
              )}
              <form action={removeFoundryPackage.bind(null, release.id)}>
                <SubmitButton className="btn btn-sm btn-ghost">Remove</SubmitButton>
              </form>
            </div>
          )}
        </div>
        {manifest ? (
          <div className="space-y-4">
            {release.packageRoot && (
              <p className="text-sm text-muted">
                module.json was found in <code className="font-mono">{release.packageRoot}</code> — Foundry is served a
                zip of just that folder. The full upload stays available as a normal download.
              </p>
            )}
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-muted">Module id</dt>
                <dd className="font-mono">{manifest.id}</dd>
              </div>
              <div>
                <dt className="text-muted">Title</dt>
                <dd>{manifest.title}</dd>
              </div>
              <div>
                <dt className="text-muted">Version</dt>
                <dd className="font-mono">{manifest.version}</dd>
              </div>
              <div>
                <dt className="text-muted">Compatibility</dt>
                <dd>{compatibilityLabel(manifest) ?? "—"}</dd>
              </div>
            </dl>
            {warnings.length > 0 && (
              <Alert>
                <ul className="space-y-1">
                  {warnings.map((w) => (
                    <li key={w} className="flex gap-2">
                      <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {w}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
            <div className="space-y-3">
              <div>
                <p className="label">Install link (always the latest release)</p>
                <CopyField value={stableManifestUrl(origin, project.slug)} />
              </div>
              <div>
                <p className="label">This version only</p>
                <CopyField value={versionManifestUrl(origin, project.slug, release.tag)} />
                <p className="hint">
                  Served module.json has <code>manifest</code> and <code>download</code> rewritten to these addresses;
                  the zip is served from <span className="font-mono">{packageZipUrl(origin, project.slug, release.tag)}</span>.
                </p>
              </div>
            </div>
            {!configuredPublicUrl() && (
              <p className="hint">
                Links use the address you&apos;re browsing from. Set <code>PUBLIC_URL</code> in .env (e.g.
                https://code.example.com) so they never change — installed modules keep this link for updates.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted">
            Upload the module zip above — the one with <code>module.json</code> at its root — and it&apos;s detected
            automatically. Or click “Use as Foundry module” next to an uploaded zip.
          </p>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Details</h2>
        <ActionForm action={updateRelease.bind(null, release.id)} className="card max-w-2xl space-y-4 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="tag">Tag</label>
              <input id="tag" name="tag" className="input font-mono" required defaultValue={release.tag} />
            </div>
            <div>
              <label className="label" htmlFor="title">Title</label>
              <input id="title" name="title" className="input" defaultValue={release.title} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="notes">Release notes</label>
            <textarea id="notes" name="notes" className="input min-h-40 font-mono" defaultValue={release.notes} />
          </div>
          <SubmitButton>Save</SubmitButton>
        </ActionForm>
      </section>
    </div>
  );
}
