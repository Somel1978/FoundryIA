/** Formatting helpers for tool output, tuned for language models. */

export const LIMITS = {
  /** Lines returned by one read call; page with start_line for more. */
  maxLines: 2000,
  /** Characters returned by one read call. */
  maxChars: 200_000,
  /** Longest single line shown before it is cut. */
  maxLineChars: 2000,
  /** Largest text file read in full (for paging). */
  maxFileBytes: 10 * 1024 * 1024,
  /** Largest image returned inline. */
  maxImageBytes: 5 * 1024 * 1024,
  /** Most entries returned by a listing. */
  maxListEntries: 5000,
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Renders a slice of a text file `cat -n` style (line number, tab, text),
 * with a header and a hint on how to continue when the slice is cut short.
 */
export function numberedLines(label: string, text: string, startLine = 1, endLine?: number): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop(); // trailing newline
  const total = lines.length;
  if (total === 0 || (total === 1 && lines[0] === "")) return `${label} — empty file`;

  const start = Math.max(1, Math.min(startLine, total));
  const requestedEnd = Math.min(endLine ?? total, total);
  const out: string[] = [];
  let chars = 0;
  let last = start - 1;
  const width = String(requestedEnd).length;
  for (let n = start; n <= requestedEnd; n++) {
    if (n - start >= LIMITS.maxLines || chars > LIMITS.maxChars) break;
    let line = lines[n - 1]!;
    if (line.length > LIMITS.maxLineChars) line = `${line.slice(0, LIMITS.maxLineChars)} … [line cut, ${line.length} chars]`;
    out.push(`${String(n).padStart(width)}\t${line}`);
    chars += line.length + width + 2;
    last = n;
  }
  const header = `${label} — lines ${start}-${last} of ${total}`;
  const more = last < requestedEnd ? `\n… stopped at line ${last}. Continue with start_line=${last + 1}.` : "";
  return `${header}\n${out.join("\n")}${more}`;
}

export function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

export function json(value: unknown) {
  return text(JSON.stringify(value, null, 2));
}

export function errorResult(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}
