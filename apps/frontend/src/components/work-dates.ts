const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const pad = (value: number) => String(value).padStart(2, "0");

export function isWorkDate(value: string | undefined | null): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return fromUtcMs(Date.UTC(year, month - 1, day)) === value;
}

function utcMs(date: string): number {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function fromUtcMs(ms: number): string {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function toWorkDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function diffDays(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / DAY_MS);
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(utcMs(date) + days * DAY_MS);
}

export function dayOfWeek(date: string): number {
  return new Date(utcMs(date)).getUTCDay();
}

export function startOfWeek(date: string): string {
  return addDays(date, -((dayOfWeek(date) + 6) % 7));
}

export function formatWorkDate(date: string, today?: string): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const label = `${MONTHS[month - 1]} ${day}`;
  return !today || Number(today.slice(0, 4)) === year ? label : `${label}, ${year}`;
}

export type DueTone = "overdue" | "soon" | "later" | "none";

export function dueTone(dueDate: string | null | undefined, done: boolean, today: string): DueTone {
  if (!dueDate || done || !isWorkDate(dueDate)) return "none";
  const days = diffDays(today, dueDate);
  if (days < 0) return "overdue";
  return days <= 3 ? "soon" : "later";
}

export function taskDateSpan(startDate: string | null | undefined, endDate: string | null | undefined): { start: string; end: string } | null {
  const start = startDate ?? endDate;
  const end = endDate ?? startDate;
  return start && end ? { start, end } : null;
}
