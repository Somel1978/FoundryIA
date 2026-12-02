import { Code2, Lock } from "lucide-react";
import { SnapshotList } from "@/components/snapshot-list";
import { CodeUploader } from "@/components/uploaders";
import { MAX_UPLOAD_BYTES } from "@/lib/config";
import { getProjectById } from "@/lib/projects";

export default async function ProjectCodePage({ params }: PageProps<"/admin/projects/[id]/code">) {
  const project = getProjectById((await params).id);

  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <div>
          <h2 className="section-title flex items-center gap-2">
            <Code2 className="size-5 text-accent" /> Public code
          </h2>
          <p className="mt-1 text-sm text-muted">What visitors browse on the project page and download as source.</p>
        </div>
        <div className="card p-6">
          <CodeUploader projectId={project.id} maxBytes={MAX_UPLOAD_BYTES} />
        </div>
        <SnapshotList project={project} channel="public" />
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="section-title flex items-center gap-2">
            <Lock className="size-5 text-amber-500" /> Private dev code
          </h2>
          <p className="mt-1 text-sm text-muted">
            Development packages, test harnesses and tooling. <strong className="text-fg">Never shown on the site.</strong>{" "}
            AI agents can read it only with access level &ldquo;All projects + dev code&rdquo; (Admin → AI agents). Upload a
            .zip made with <code>zip -ry</code> to keep symbolic links; code reused by several projects belongs in a shared
            package.
          </p>
        </div>
        <div className="card border-amber-500/30 p-6">
          <CodeUploader projectId={project.id} maxBytes={MAX_UPLOAD_BYTES} channel="dev" />
        </div>
        <SnapshotList project={project} channel="dev" />
      </section>
    </div>
  );
}
