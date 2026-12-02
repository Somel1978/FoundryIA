import type { Project } from "@foundry/db";

export function SharedPackageFields({ pkg }: { pkg?: Project }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="name">Name</label>
          <input id="name" name="name" className="input" required maxLength={100} defaultValue={pkg?.name} placeholder="Harness core" />
        </div>
        <div>
          <label className="label" htmlFor="slug">Slug</label>
          <input id="slug" name="slug" className="input font-mono" maxLength={64} defaultValue={pkg?.slug} placeholder="generated from the name" />
          <p className="hint">Agents refer to the package by this name.</p>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="originPath">Original location</label>
        <input
          id="originPath"
          name="originPath"
          className="input font-mono"
          maxLength={500}
          defaultValue={pkg?.originPath ?? ""}
          placeholder="e.g. /home/claude/shared/harness-core"
        />
        <p className="hint">
          The folder this package lives in where dev code is built. Filled in from the package&apos;s own{" "}
          <code>dev.json</code> (<code>&quot;origin&quot;</code>) when you upload it. Links in projects&apos; dev code that
          point under it resolve to this package.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="description">Description</label>
        <textarea id="description" name="description" className="input min-h-20" maxLength={2000} defaultValue={pkg?.description} />
      </div>
    </>
  );
}
