"use client";

import { Dices, X } from "lucide-react";
import { useState } from "react";
import { CopyField } from "./copy-field";

/** "Install in Foundry VTT" button that reveals the manifest URL and steps. */
export function FoundryInstall({
  manifestUrl,
  moduleId,
  version,
  compatibility,
}: {
  manifestUrl: string;
  moduleId: string;
  version: string;
  compatibility: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Dices className="size-4" /> Install in Foundry VTT
      </button>
      {open && (
        <div className="card order-last mt-2 w-full basis-full space-y-4 p-5 text-left">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-display font-semibold">Install in Foundry VTT</p>
              <p className="mt-0.5 text-sm text-muted">
                <span className="font-mono">{moduleId}</span> · v{version}
                {compatibility && <> · {compatibility}</>}
              </p>
            </div>
            <button type="button" className="btn btn-ghost btn-icon" onClick={() => setOpen(false)} aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <CopyField value={manifestUrl} label="Copy link" />
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>
              In Foundry, open <strong className="text-fg">Add-on Modules</strong> →{" "}
              <strong className="text-fg">Install Module</strong>.
            </li>
            <li>
              Paste the link into <strong className="text-fg">Manifest URL</strong> at the bottom and click{" "}
              <strong className="text-fg">Install</strong>.
            </li>
            <li>
              Updates arrive through Foundry&apos;s <strong className="text-fg">Check for Updates</strong> — this link
              always points to the latest release.
            </li>
          </ol>
        </div>
      )}
    </>
  );
}
