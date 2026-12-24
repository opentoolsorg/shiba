// The parts that every film shares: its types, its easing and its small drawings.
import type { Coat, CrewState } from "./crew.ts";

export type FilmKind = "job" | "web" | "chat" | "link" | "room" | "data" | "brain" | "live" | "slack" | "teams" | "discord";
export interface FilmSpec {
	kind: FilmKind;
	coat?: Coat;
	name?: string;
	ask?: string;
	title?: string;
	plan?: string[];
	file?: string;
	head?: string;
	flag?: string;
	why?: string;
}
export type Ease = (p: number) => number;
export type Beat = readonly [label: string, from: number, still: number];
export type Step = readonly [time: number, part: string | null, x: number, y: number];
export interface Parts {
	(selector: string): HTMLElement;
	all(selector: string): HTMLElement[];
}
export interface Film {
	root: HTMLElement;
	stage: HTMLElement;
	spec: FilmSpec;
	t: number;
	seen: boolean;
	slim: boolean;
	size: readonly [number, number];
	/** How far the feed has scrolled, so the pointer lands on what people see. */
	scroll: number;
	gap(a: string, b: string): number;
	mood(state: CrewState): void;
	camera(el: HTMLElement, p: number, zoom: number): void;
	move(el: HTMLElement, t: number, path: Step[]): void;
	draw(): void;
	run(dt: number): void;
}
export interface Kind {
	wide: readonly [number, number];
	slim: readonly [number, number];
	length: number;
	poster: number;
	beats: Beat[];
	html(s: FilmSpec): string;
	draw(t: number, q: Parts, f: Film): void;
}

export const INOUT: Ease = (p) => (p < .5 ? 8 * p ** 4 : 1 - (-2 * p + 2) ** 4 / 2);
export const OUT: Ease = (p) => 1 - (1 - p) ** 4;
// How far t is between two moments, from 0 to 1.
export const seg = (t: number, from: number, to: number, ease: Ease = OUT): number => ease(Math.min(1, Math.max(0, (t - from) / (to - from))));
export const bar = (w: number, tone = ""): string => `<i class="ln ${tone}" style="width:${w}%"></i>`;
const ARROW = '<path d="M4 2l15 11-7 1.200L8.500 21z"/>';
export const cursor = (cls = "", name = ""): string => `<div class="cur ${cls}"><svg viewBox="0 0 24 24" aria-hidden="true">${ARROW}</svg>${name && `<b>${name}</b>`}</div>`;
export const row = (text: string, i: number): string => `<li class="st" data-i="${i}"><i class="tick"><svg viewBox="0 0 16 16"><path d="M3.500 8.500l3 3 6-7"/></svg></i><span>${text}</span></li>`;

export const lift = (el: HTMLElement, p: number, far: number) => { el.style.opacity = Math.max(0, p).toFixed(3); el.style.transform = `translateY(${((1 - p) * far).toFixed(1)}px)`; };
export const press = (el: HTMLElement, t: number, at: number, keep = false) => {
  const p = seg(t, at - .1, at, (x) => x) - seg(t, at + .04, at + .2, (x) => x);
  if (!keep || p) el.style.transform = `scale(${(1 - p * .07).toFixed(3)})`;
};
