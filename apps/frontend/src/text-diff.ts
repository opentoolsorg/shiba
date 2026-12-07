export type TextDiffLine = { kind: "same" | "added" | "removed"; text: string };

/** Text deliverables are capped at 16 KiB, so a quadratic LCS stays small; refuse anything far larger. */
export const MAX_TEXT_DIFF_LINES = 2_000;

/** Line-level LCS diff. Returns null when either side exceeds the line cap. */
export function diffTextLines(before: string, after: string): TextDiffLine[] | null {
  const left = before.replace(/\r\n/g, "\n").split("\n");
  const right = after.replace(/\r\n/g, "\n").split("\n");
  if (left.length > MAX_TEXT_DIFF_LINES || right.length > MAX_TEXT_DIFF_LINES) return null;
  const width = right.length + 1;
  const lengths = new Uint16Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      lengths[i * width + j] = left[i] === right[j]
        ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
        : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0);
    }
  }
  const lines: TextDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      lines.push({ kind: "same", text: left[i] ?? "" });
      i++;
      j++;
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      lines.push({ kind: "removed", text: left[i++] ?? "" });
    } else {
      lines.push({ kind: "added", text: right[j++] ?? "" });
    }
  }
  while (i < left.length) lines.push({ kind: "removed", text: left[i++] ?? "" });
  while (j < right.length) lines.push({ kind: "added", text: right[j++] ?? "" });
  return lines;
}
