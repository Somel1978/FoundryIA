import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { CircleAlert, CircleCheck, PackageOpen, TriangleAlert } from "lucide-react";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/action-form";
import { SharedPackageFields } from "@/components/shared-fields";
import { SnapshotList } from "@/components/snapshot-list";
import { Alert, Badge } from "@/components/ui";
import { CodeUploader } from "@/components/uploaders";
import { deleteProject, setSharedOrigin, updateSharedPackage } from "@/lib/actions/admin";
import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { getProjectById } from "@/lib/projects";
import { linksToPackage } from "@/lib/shared-origin";

export const metadata: Metadata = { title: "Shared package" };

export default async function SharedPackagePage({ params }: PageProps<"/admin/shared/[id]">) {
  const pkg = getProjectById((await params).id);
  if (pkg.kind !== "shared") notFound();
  const links = await linksToPackage(pkg.slug, pkg.originPath);
  // Locations the links imply but that don't match the current one: offer them.
  const suggestions = [...new Set(links.filter((l) => !l.resolves && l.implied).map((l) => l.implied!))];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <PackageOpen className="size-7 text-amber-500" />
        <h1 className="text-2xl font-semibold">{pkg.name}</h1>
        <Badge color="amber">Shared dev package · private</Badge>
        <span className="font-mono text-xs text-muted">{pkg.slug}</span>
      </div>

      <section className="space-y-4">
        <h2 className="section-title">Code</h2>
        <div className="card border-amber-500/30 p-6">
          <CodeUploader projectId={pkg.id} maxBytes={MAX_UPLOAD_BYTES} channel="dev" />
          <p className="hint mt-3">Upload a .zip made with <code>zip -ry</code> to keep symbolic links.</p>
        </div>
        <SnapshotList project={pkg} channel="dev" />
      </section>

      <section className="card space-y-4 p-6">
        <h2 className="section-title">Used by</h2>
        {!pkg.originPath && (
          <Alert>
            No original location yet, so links in projects&apos; dev code can&apos;t find this package. Upload a version
            whose <code>dev.json</code> has <code>&quot;origin&quot;</code>, or set it below.
          </Alert>
        )}
        {suggestions.map((origin) => (
          <form key={origin} action={setSharedOrigin.bind(null, pkg.id, origin)} className="flex flex-wrap items-center gap-3">
            <p className="text-sm">
              Projects link to this package at <code>{origin}</code>.
            </p>
            <SubmitButton className="btn btn-primary">Use this location</SubmitButton>
          </form>
        ))}
        {links.length === 0 ? (
          <p className="text-sm text-muted">No project&apos;s dev code links to this package yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {links.map((l) => (
              <li key={`${l.projectId}:${l.link}`} className="flex items-start gap-2">
                {l.resolves ? (
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                ) : (
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
                )}
                <span className="min-w-0">
                  <Link href={`/admin/projects/${l.projectId}/code`} className="link">
                    {l.projectName}
                  </Link>{" "}
                  <span className="font-mono break-all text-muted">
                    {l.link} → {l.target}
                  </span>
                  {!l.resolves && <span className="text-amber-600 dark:text-amber-400"> (doesn&apos;t resolve)</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ActionForm action={updateSharedPackage.bind(null, pkg.id)} className="card space-y-5 p-6">
        <h2 className="section-title">Details</h2>
        <SharedPackageFields key={pkg.originPath ?? ""} pkg={pkg} />
        <SubmitButton>Save</SubmitButton>
      </ActionForm>

      <section className="card border-red-500/30 p-6">
        <h2 className="section-title flex items-center gap-2 text-red-600 dark:text-red-400">
          <TriangleAlert className="size-5" /> Delete package
        </h2>
        <p className="mt-1 mb-4 text-sm text-muted">Deletes the package and all its uploads. Links to it in projects stop resolving.</p>
        <form action={deleteProject.bind(null, pkg.id)}>
          <ConfirmButton message={`Delete "${pkg.name}" permanently?`}>Delete package</ConfirmButton>
        </form>
      </section>
    </div>
  );
}
