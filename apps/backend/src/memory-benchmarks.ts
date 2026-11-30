/** Dataset-agnostic memory-review benchmark hooks shaped by LoCoMo/ConvoMem-style operation evaluation. */

export interface MemoryBenchmarkOperation {
  type: "add" | "update" | "forget";
  key: string;
  content?: string;
}

export interface MemoryBenchmarkResult {
  totalExpected: number;
  correct: number;
  missing: number;
  hallucinated: number;
  operationAccuracy: number;
  hallucinationRate: number;
  inputTokens?: number;
  outputTokens?: number;
  elapsedMs?: number;
}

function normalize(text: string | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function keyOf(operation: MemoryBenchmarkOperation): string {
  return `${operation.type}:${operation.key}:${normalize(operation.content)}`;
}

/** Compare expected and actual add/update/forget operations without depending on a benchmark vendor format. */
export function evaluateMemoryReviewOperations(input: {
  expected: MemoryBenchmarkOperation[];
  actual: MemoryBenchmarkOperation[];
  usage?: { inputTokens?: number; outputTokens?: number };
  elapsedMs?: number;
}): MemoryBenchmarkResult {
  const expected = new Map<string, number>();
  for (const operation of input.expected) expected.set(keyOf(operation), (expected.get(keyOf(operation)) ?? 0) + 1);
  let correct = 0;
  let hallucinated = 0;
  for (const operation of input.actual) {
    const key = keyOf(operation);
    const count = expected.get(key) ?? 0;
    if (count > 0) {
      correct += 1;
      if (count === 1) expected.delete(key);
      else expected.set(key, count - 1);
    } else {
      hallucinated += 1;
    }
  }
  const missing = [...expected.values()].reduce((sum, count) => sum + count, 0);
  const totalExpected = input.expected.length;
  return {
    totalExpected,
    correct,
    missing,
    hallucinated,
    operationAccuracy: totalExpected === 0 ? (hallucinated === 0 ? 1 : 0) : correct / totalExpected,
    hallucinationRate: input.actual.length === 0 ? 0 : hallucinated / input.actual.length,
    ...(input.usage?.inputTokens !== undefined ? { inputTokens: input.usage.inputTokens } : {}),
    ...(input.usage?.outputTokens !== undefined ? { outputTokens: input.usage.outputTokens } : {}),
    ...(input.elapsedMs !== undefined ? { elapsedMs: input.elapsedMs } : {}),
  };
}
