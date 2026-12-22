/** A shorter quote matches almost any text, so it proves nothing. */
const MIN_QUOTE_CHARS = 12;
/** A transcript can have one very long line. Then the quote alone is easier to check. */
const MAX_SENTENCE_CHARS = 600;
/** Scripts that write words with no space between them, so a match can start inside a word. */
const NO_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** One form for a text, so that spaces, quote marks and capitals do not hide a match. */
function comparable(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const inWord = (character: string | undefined) =>
  character !== undefined && /[\p{L}\p{N}\p{M}]/u.test(character) && !NO_SPACES.test(character);

/**
 * A model can misquote, so this returns a line only when the source really holds the quote. It
 * returns the complete sentence of the source, so a "not" before the quote stays visible.
 */
export function quoteFinder(source: string): (quote: string | null | undefined) => string | null {
  const sentences = source
    .split(/(?<=[.!?])\s+|\n+/)
    .flatMap((text) => (text.trim() ? [text.trim()] : []));
  let searchable = "";
  const starts = sentences.map((sentence) => {
    if (searchable) searchable += " ";
    const start = searchable.length;
    searchable += comparable(sentence);
    return start;
  });
  return (quote) => {
    const candidate = comparable(quote ?? "")
      .replace(/^"|"$/g, "")
      .trim();
    if (candidate.length < MIN_QUOTE_CHARS) return null;
    for (
      let at = searchable.indexOf(candidate);
      at !== -1;
      at = searchable.indexOf(candidate, at + 1)
    ) {
      const end = at + candidate.length;
      // "May 1" is not a quote of "May 10".
      if (
        (inWord(searchable[at - 1]) && inWord(candidate[0])) ||
        (inWord(searchable[end]) && inWord(candidate.at(-1)))
      )
        continue;
      const found = sentences
        .filter(
          (_, index) =>
            starts[index]! < end && (starts[index + 1] ?? Number.POSITIVE_INFINITY) > at,
        )
        .join(" ");
      return found.length <= MAX_SENTENCE_CHARS ? found : (quote ?? "").trim();
    }
    return null;
  };
}

const wordsOf = (text: string) =>
  comparable(text)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether each word of a name or a date is a complete word in the source. Accents and order do not count. */
export function wordFinder(source: string): (text: string) => boolean {
  const words = new Set(wordsOf(source));
  return (text) => {
    const wanted = wordsOf(text);
    return wanted.length > 0 && wanted.every((word) => words.has(word));
  };
}
