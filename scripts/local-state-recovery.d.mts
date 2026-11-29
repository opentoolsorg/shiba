export function lsofNoMatchIsBenign(
  error: { code?: unknown; stdout?: string; stderr?: string } | undefined,
  root: string,
): boolean;
