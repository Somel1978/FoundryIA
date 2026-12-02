"use client";

import { Check, Copy } from "lucide-react";
import { useRef, useState } from "react";

/** Read-only URL field with a copy button (works on plain-HTTP LAN too). */
export function CopyField({
  value,
  label = "Copy",
  ariaLabel = "Manifest URL",
}: {
  value: string;
  label?: string;
  /** Accessible name of the field. */
  ariaLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard API needs HTTPS; fall back to selecting + execCommand.
      inputRef.current?.select();
      document.execCommand("copy");
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="flex gap-2">
      <input
        ref={inputRef}
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        className="input font-mono text-xs"
        aria-label={ariaLabel}
      />
      <button type="button" onClick={copy} className="btn shrink-0" aria-live="polite">
        {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
        {copied ? "Copied" : label}
      </button>
    </div>
  );
}
