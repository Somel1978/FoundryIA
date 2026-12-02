import type { Metadata } from "next";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { SharedPackageFields } from "@/components/shared-fields";
import { PageHeader } from "@/components/ui";
import { createSharedPackage } from "@/lib/actions/admin";

export const metadata: Metadata = { title: "New shared package" };

export default function NewSharedPackagePage() {
  return (
    <div className="max-w-3xl">
      <PageHeader
        title="New shared package"
        description="Private dev code reused by several projects (e.g. a common test harness). Never public; readable by agents with dev access."
      />
      <ActionForm action={createSharedPackage} className="card space-y-5 p-6">
        <SharedPackageFields />
        <SubmitButton pendingText="Creating…">Create package</SubmitButton>
      </ActionForm>
    </div>
  );
}
