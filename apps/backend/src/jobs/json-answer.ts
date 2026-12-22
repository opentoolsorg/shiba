import type { z } from "zod";
import { extractJsonObject } from "../meeting-capture.js";

/** The JSON object in a model's answer, or null when it is missing or has the wrong shape. */
export function parseAnswer<T extends z.ZodType>(text: string, schema: T): z.output<T> | null {
  try {
    return schema.safeParse(JSON.parse(extractJsonObject(text))).data ?? null;
  } catch {
    return null;
  }
}
