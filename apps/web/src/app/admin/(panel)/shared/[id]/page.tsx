import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PackageOpen, TriangleAlert } from "lucide-react";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/action-form";
import { SharedPackageFields } from "@/components/shared-fields";
import { SnapshotList } from "@/components/snapshot-list";
import { Badge } from "@/components/ui";
import { CodeUploader } from "@/components/uploaders";
import { deleteProject, updateSharedPackage } from "@/lib/actions/admin";
import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { getProjectById } from "@/lib/projects";

export const metadata: Metadata = { title: "Shared package" };

export default async function SharedPackagePage({ params }: PageProps<"/admin/shared/[id]">) {
  const pkg = getProjectById((await params).id);
  if (pkg.kind !== "shared") notFound();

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

      <ActionForm action={updateSharedPackage.bind(null, pkg.id)} className="card space-y-5 p-6">
        <h2 className="section-title">Details</h2>
        <SharedPackageFields pkg={pkg} />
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
