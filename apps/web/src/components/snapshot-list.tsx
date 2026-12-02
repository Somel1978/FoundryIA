import Link from "next/link";
import { Download } from "lucide-react";
import { and, desc, eq, getDb, snapshots, type CodeChannel, type Project } from "@foundry/db";
import { ConfirmButton } from "@/components/action-form";
import { Badge, EmptyState } from "@/components/ui";
import { removeSnapshot, setCurrentSnapshot } from "@/lib/actions/admin";
import { formatBytes, formatDateTime } from "@/lib/format";

/** Upload history for one code channel, with make-live / download / delete. */
export function SnapshotList({ project, channel }: { project: Project; channel: CodeChannel }) {
  const list = getDb()
    .select()
    .from(snapshots)
    .where(and(eq(snapshots.projectId, project.id), eq(snapshots.channel, channel)))
    .orderBy(desc(snapshots.createdAt))
    .all();
  const liveId = channel === "dev" ? project.devSnapshotId : project.currentSnapshotId;
  if (list.length === 0) {
    return <EmptyState title={channel === "dev" ? "No dev code uploaded yet" : "No code uploaded yet"} />;
  }
  return (
    <ul className="card divide-y divide-border">
      {list.map((s) => {
        const live = s.id === liveId;
        return (
          <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{s.message}</span>
                {live && <Badge color={channel === "dev" ? "amber" : "green"}>{channel === "dev" ? "Current" : "Live"}</Badge>}
              </div>
              <div className="text-xs text-muted">
                {formatDateTime(s.createdAt)} · {s.fileCount} files · {formatBytes(s.totalBytes)}
              </div>
            </div>
            <a href={`/api/admin/snapshots/${s.id}/archive`} className="btn btn-sm" title="Download as .zip">
              <Download className="size-3.5" /> .zip
            </a>
            {live ? (
              channel === "public" && (
                <Link href={`/p/${project.slug}`} className="btn btn-sm">
                  Browse
                </Link>
              )
            ) : (
              <>
                <form action={setCurrentSnapshot.bind(null, project.id, s.id)}>
                  <button type="submit" className="btn btn-sm">
                    {channel === "dev" ? "Make current" : "Make live"}
                  </button>
                </form>
                <form action={removeSnapshot.bind(null, project.id, s.id)}>
                  <ConfirmButton
                    message={
                      channel === "dev"
                        ? "Delete this dev upload?"
                        : "Delete this snapshot? Fix suggestions based on it are deleted too."
                    }
                    className="btn btn-sm btn-danger"
                  >
                    Delete
                  </ConfirmButton>
                </form>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
