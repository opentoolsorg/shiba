import { z } from "zod";
import { extractJsonObject } from "../meeting-capture.js";

/** The JSON object in a model's answer, or null when it is missing or has the wrong shape. */
export function parseAnswer<T extends z.ZodType>(text: string, schema: T): z.output<T> | null {
  try {
    return schema.safeParse(JSON.parse(extractJsonObject(text))).data ?? null;
  } catch {
    return null;
  }
}

// One bad item does not lose the answer. The person paid for it, and the rest is still useful.
export const answerLine = z
  .string()
  .trim()
  .min(1)
  .transform((text) => text.slice(0, 1_000));
/** The number of a source in the prompt, or null. A model can write it as text or in brackets. */
export const answerNumber = z.preprocess((value) => {
  const one: unknown = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? Number(/^\W*(\d+)\W*$/.exec(one)?.[1] ?? Number.NaN) : one;
}, z.number().int().nullable().catch(null));
/** The items that fit the schema, up to a limit. */
export const answerItems = <T extends z.ZodType>(item: T, limit: number) =>
  z
    .unknown()
    .optional()
    .transform((value) =>
      (Array.isArray(value) ? value : value ? [value] : [])
        .flatMap((one): z.output<T>[] => {
          const read = item.safeParse(one);
          return read.success ? [read.data] : [];
        })
        .slice(0, limit),
    );
