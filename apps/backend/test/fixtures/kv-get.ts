type Stored = string | null | undefined;

/** The `get` of a KV namespace over a plain lookup: one key gives its value, a list of keys gives a Map. */
export function kvGet(read: (key: string) => Stored | Promise<Stored>) {
  return async (key: string | string[]) => Array.isArray(key)
    ? new Map(await Promise.all(key.map(async (item) => [item, await read(item) ?? null] as const)))
    : read(key) ?? null;
}
