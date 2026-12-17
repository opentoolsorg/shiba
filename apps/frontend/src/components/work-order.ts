export interface WorkOrderedTask {
  id: string;
  rank?: number;
  createdAt?: number;
  updatedAt?: number;
}

export function compareWorkOrder(a: WorkOrderedTask, b: WorkOrderedTask): number {
  const rankA = a.rank ?? a.createdAt ?? a.updatedAt ?? 0;
  const rankB = b.rank ?? b.createdAt ?? b.updatedAt ?? 0;
  return rankA - rankB || (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id);
}

export function sortByWorkOrder<T extends WorkOrderedTask>(tasks: readonly T[]): T[] {
  return [...tasks].sort(compareWorkOrder);
}
