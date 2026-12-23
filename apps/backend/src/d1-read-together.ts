interface Waiting { statement: D1PreparedStatement; resolve: (result: D1Result<unknown>) => void; reject: (error: unknown) => void }

/**
 * A view of the database that sends reads started at the same time in one D1 call. Each check keeps
 * its own statements and order, so a list of rooms costs as many calls as one room. Reads only: when
 * the shared call fails, each read is sent again alone, so one bad row fails only its own check.
 */
export function readTogether(database: D1Database): D1Database {
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  let waiting: Waiting[] = [];
  const flush = () => {
    const sent = waiting;
    waiting = [];
    database.batch(sent.map(({ statement }) => statement)).then(
      (results) => sent.forEach(({ resolve }, index) => resolve(results[index]!)),
      () => sent.forEach(({ statement, resolve, reject }) => { statement.all().then(resolve, reject); }),
    );
  };
  const read = (statement: D1PreparedStatement) => new Promise<D1Result<unknown>>((resolve, reject) => {
    // A timer runs after every check that can continue now has asked for its next row.
    if (waiting.length === 0) setTimeout(flush, 0);
    waiting.push({ statement, resolve, reject });
  });
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      all: () => read(statement),
      first: async () => (await read(statement)).results[0] ?? null,
    } as unknown as D1PreparedStatement;
    originals.set(wrapped, statement);
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(database.prepare(sql)),
    batch: (statements: D1PreparedStatement[]) => Promise.all(statements.map((statement) => read(originals.get(statement)!))),
  } as unknown as D1Database;
}
