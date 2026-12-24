/** Name and alias normalization shared by matching, lookup and the extraction writer. */

/** Lowercase, strip accents and punctuation, collapse whitespace. Stable key for exact name matches. */
export function brainNameKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}@.+_-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Words of a name key, for partial (first-name) candidates. */
export function brainNameTokens(value: string): string[] {
  return brainNameKey(value)
    .split(" ")
    .filter((token) => token.length > 1 && !token.includes("@"));
}

export type BrainAliasKind = "name" | "email" | "slack_user" | "teams_user" | "handle";

/** Classify an alias string the source showed for a subject. */
export function brainAliasOf(raw: string): { kind: BrainAliasKind; value: string } | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
    return { kind: "email", value: value.toLowerCase() };
  if (/^@[\w.-]{1,80}$/.test(value)) return { kind: "handle", value: value.slice(1).toLowerCase() };
  const key = brainNameKey(value);
  return key ? { kind: "name", value: key } : null;
}

/** Escape data for a prompt data block so it cannot close the block or open a tag. */
export function brainPromptSafe(value: string): string {
  return value.replace(/[<>&]/g, (char) =>
    char === "<" ? "\\u003c" : char === ">" ? "\\u003e" : "\\u0026",
  );
}

export function brainId(prefix: "bent" | "bclm" | "bcor" | "blck" | "bmrg"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Split text into parts of at most `size` characters, on line breaks where it can and inside a
 * line only when one line is longer than `size`.
 */
export function splitBrainText(text: string, size: number): string[] {
  const parts: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const pieces: string[] = [];
    for (let start = 0; start < line.length || start === 0; start += size) {
      pieces.push(line.slice(start, start + size));
      if (line.length <= size) break;
    }
    for (const piece of pieces) {
      const joined = current ? `${current}\n${piece}` : piece;
      if (joined.length <= size) current = joined;
      else {
        if (current) parts.push(current);
        current = piece;
      }
    }
  }
  if (current) parts.push(current);
  return parts;
}
