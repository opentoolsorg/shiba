/** Longest reply excerpt quoted into the composer; the composer accepts 8,000 characters. */
export const REPLY_QUOTE_MAX_LENGTH = 1_000;

/**
 * Puts an employee reply in front of the draft as a Markdown quote, so the
 * next message says which answer it responds to. Text already in the draft
 * stays after the quote.
 */
export function quoteForReply(reply: string, draft: string): string {
  const text = reply.trim();
  if (text === "") return draft;
  const excerpt =
    text.length > REPLY_QUOTE_MAX_LENGTH ? `${text.slice(0, excerptEnd(text)).trimEnd()}…` : text;
  const quote = excerpt
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
  // Keep the draft as typed, so its own spacing and an earlier quote stay intact.
  return draft.trim() === "" ? `${quote}\n\n` : `${quote}\n\n${draft}`;
}

/** Cut point for the excerpt, moved back one unit so it never splits a surrogate pair. */
function excerptEnd(text: string): number {
  const last = text.charCodeAt(REPLY_QUOTE_MAX_LENGTH - 1);
  return last >= 0xd800 && last <= 0xdbff ? REPLY_QUOTE_MAX_LENGTH - 1 : REPLY_QUOTE_MAX_LENGTH;
}
