import { Dices, Download, FileArchive, Package } from "lucide-react";
import { headers } from "next/headers";
import { and, desc, eq, getDb, releases } from "@foundry/db";
import { CopyField } from "@/components/copy-field";
import { Markdown } from "@/components/markdown";
import { Badge, EmptyState } from "@/components/ui";
import { releaseDownloadTotals } from "@/lib/downloads";
import { compatibilityLabel, parseStoredManifest, publicOrigin, versionManifestUrl } from "@/lib/foundry";
import { downloadsLabel, formatBytes, formatDate } from "@/lib/format";
import { getViewableProject } from "@/lib/projects";

export default async function ReleasesPage({ params }: PageProps<"/p/[slug]/releases">) {
  const project = await getViewableProject((await params).slug);
  const list = getDb().query.releases.findMany({
    where: and(eq(releases.projectId, project.id), eq(releases.published, true)),
    orderBy: desc(releases.publishedAt),
    with: { assets: true },
  }).sync();

  const totals = releaseDownloadTotals(project.id);
  const origin = publicOrigin(await headers());
  if (list.length === 0) return <EmptyState title="No releases yet" icon={Package} />;

  return (
    <div className="space-y-6">
      {list.map((release, i) => (
        <section
          key={release.id}
          id={release.tag}
          className={`card p-6 sm:p-8 ${i === 0 ? "border-accent/40 shadow-xl shadow-accent/5" : ""}`}
        >
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h2 className="text-2xl font-semibold">{release.title}</h2>
            <Badge color="blue">{release.tag}</Badge>
            {i === 0 && <Badge color="green">Latest</Badge>}
            <span className="text-sm text-muted">{formatDate(release.publishedAt)}</span>
            {release.assets.length > 0 && (
              <span className="ml-auto inline-flex items-center gap-1.5 text-sm text-muted">
                <Download className="size-4" /> {downloadsLabel(totals.get(release.id) ?? 0)}
              </span>
            )}
          </div>
          {release.notes && <Markdown>{release.notes}</Markdown>}
          {(() => {
            const manifest = parseStoredManifest(release);
            if (!manifest) return null;
            const compat = compatibilityLabel(manifest);
            return (
              <div className="mt-6 rounded-xl border border-accent/25 bg-accent/5 p-4">
                <p className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <Dices className="size-4 text-accent" />
                  <span className="font-medium">Foundry VTT module</span>
                  <span className="font-mono text-muted">
                    {manifest.id} v{manifest.version}
                  </span>
                  {compat && <Badge color="violet">{compat}</Badge>}
                </p>
                <CopyField value={versionManifestUrl(origin, project.slug, release.tag)} label="Copy link" />
                <p className="hint">
                  Installs this exact version. To always get the latest, use “Install in Foundry VTT” at the top.
                </p>
              </div>
            );
          })()}
          <div className="mt-6">
            <h3 className="mb-2 text-sm font-medium text-muted">Assets</h3>
            {release.assets.length === 0 ? (
              <p className="text-sm text-muted">No downloadable files.</p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                {release.assets.map((asset) => (
                  <li key={asset.id}>
                    <a
                      href={`/downloads/${asset.id}`}
                      className="group flex items-center gap-3 px-4 py-3 text-sm transition hover:bg-surface-2"
                    >
                      <FileArchive className="size-4 shrink-0 text-accent" />
                      <span className="flex-1 truncate font-mono group-hover:text-accent">{asset.filename}</span>
                      {asset.id === release.packageAssetId && <Badge color="violet">Foundry module</Badge>}
                      <span className="shrink-0 text-xs text-muted">
                        {formatBytes(asset.size)} · {downloadsLabel(asset.downloadCount)}
                      </span>
                      <Download className="size-4 shrink-0 text-muted group-hover:text-accent" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
