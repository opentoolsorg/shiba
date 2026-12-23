/** Counts network trips to D1 from now on. A batch is one trip, whatever it holds. */
export function countD1Trips(env: { AGENT_AUDIT?: D1Database }): () => number {
  const database = env.AGENT_AUDIT;
  if (!database) throw new Error("The test needs a D1 database.");
  let trips = 0;
  const trip = <T>(run: () => T): T => { trips += 1; return run(); };
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => ({
    ...statement,
    bind: (...values: unknown[]) => wrap(statement.bind(...values)),
    first: () => trip(() => statement.first()),
    all: () => trip(() => statement.all()),
    run: () => trip(() => statement.run()),
  }) as D1PreparedStatement;
  env.AGENT_AUDIT = {
    ...database,
    prepare: (sql: string) => wrap(database.prepare(sql)),
    batch: (statements: D1PreparedStatement[]) => trip(() => database.batch(statements)),
  } as D1Database;
  return () => trips;
}
