import { z } from "zod";

/** Text of at most `max` UTF-16 units, the public limit. Zod's own `max` counts an emoji as one, so it allows up to twice as much. */
export const textUpTo = (max: number) => z.string().refine((text) => text.length <= max);

/** The same, and not only spaces. */
export const wordsUpTo = (max: number) => textUpTo(max).refine((text) => text.trim() !== "");
