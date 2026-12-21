// Short films of made-up product screens. One clock decides every frame, so a film can be
// paused, jumped or shown as a still, and always looks the same at the same second.
// `renderFilm` writes the markup on the server. `startFilms` runs the clock in the browser.
import { crew, type Coat, type CrewState } from "./crew.ts";

export type FilmKind = "job" | "web" | "chat";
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
type Ease = (p: number) => number;
type Beat = readonly [label: string, from: number, still: number];
type Step = readonly [time: number, part: string | null, x: number, y: number];
interface Parts {
	(selector: string): HTMLElement;
	all(selector: string): HTMLElement[];
}
interface Film {
	root: HTMLElement;
	stage: HTMLElement;
	spec: FilmSpec;
	t: number;
	seen: boolean;
	slim: boolean;
	size: readonly [number, number];
	gap(a: string, b: string): number;
	mood(state: CrewState): void;
	camera(el: HTMLElement, p: number, zoom: number): void;
	move(el: HTMLElement, t: number, path: Step[]): void;
	draw(): void;
	run(dt: number): void;
}
interface Kind {
	wide: readonly [number, number];
	slim: readonly [number, number];
	length: number;
	poster: number;
	beats: Beat[];
	html(s: FilmSpec): string;
	draw(t: number, q: Parts, f: Film): void;
}

const INOUT: Ease = (p) => (p < .5 ? 8 * p ** 4 : 1 - (-2 * p + 2) ** 4 / 2);
const OUT: Ease = (p) => 1 - (1 - p) ** 4;
// How far t is between two moments, from 0 to 1.
const seg = (t: number, from: number, to: number, ease: Ease = OUT): number => ease(Math.min(1, Math.max(0, (t - from) / (to - from))));
const bar = (w: number, tone = ""): string => `<i class="ln ${tone}" style="width:${w}%"></i>`;
const ARROW = '<path d="M4 2l15 11-7 1.200L8.500 21z"/>';
const cursor = (cls = "", name = ""): string => `<div class="cur ${cls}"><svg viewBox="0 0 24 24" aria-hidden="true">${ARROW}</svg>${name && `<b>${name}</b>`}</div>`;
const row = (text: string, i: number): string => `<li class="st" data-i="${i}"><i class="tick"><svg viewBox="0 0 16 16"><path d="M3.500 8.500l3 3 6-7"/></svg></i><span>${text}</span></li>`;

const KINDS: Record<FilmKind, Kind> = {
  // One job from start to end, in the Shiba workspace.
  job: {
    wide: [1040, 600], slim: [390, 620], length: 15, poster: 11.4,
    beats: [["Ask", 0, 2.8], ["Plan", 3.3, 4.7], ["Approve", 4.7, 6.1], ["Work", 6.1, 8.4], ["Check", 9, 11.4]],
    html: (s) => `<div class="win">
      <aside><b class="mark">${crew({ head: true })}Shiba</b>${(["marketing", "operations", "research", "engineering"] as const).map((c) => `<span class="${c === s.coat ? "on" : ""}">${crew({ coat: c, head: true })}${c === s.coat ? s.name : bar(58)}</span>`).join("")}<em class="new">New job</em></aside>
      <div class="talk"><div class="flow">
        <p class="fask">${s.ask}</p>
        <div class="reply"><span class="dots"><i></i><i></i><i></i></span><div class="plan1"><b>${s.title}</b><ol>${(s.plan ?? []).map(row).join("")}</ol><div class="yes"><em class="fgo">Approve</em><em class="said">Approved by you</em></div></div></div>
      </div><div class="box"><span class="typed"></span><i class="caret"></i><em class="send"><svg viewBox="0 0 16 16"><path d="M8 13V3M3.500 7.500L8 3l4.500 4.500"/></svg></em></div></div>
      <div class="side"><div class="frest">${bar(34)}${bar(62)}${bar(48)}</div><div class="doc"><header>${s.file}<em class="ready">Ready for your check</em></header><div class="sheet"><h4>${s.head}</h4>${bar(94)}${bar(88)}${bar(61)}<p class="mk"><span>${s.flag}</span><em>${s.why}</em></p>${bar(91)}${bar(74)}</div></div></div>
    </div>${cursor()}`,
    draw(t, q, f) {
      const s = f.spec, out = seg(t, 13.5, 14.1, INOUT), all = q.all;
      const typed = seg(t, 1, 2.4, (p) => p), sent = seg(t, 2.8, 3.2);
      const ask = s.ask ?? "";
      q(".typed").textContent = t < 2.8 ? ask.slice(0, Math.round(ask.length * typed)) : "";
      q(".caret").style.opacity = String(t > .8 && t < 2.8 ? 1 : 0);
      press(q(".send"), t, 2.7);
      q(".flow").style.cssText = `transform:translateY(${-out * 90}px);opacity:${1 - out}`;
      lift(q(".fask"), sent, 150);
      const dots = seg(t, 3.3, 3.5) - seg(t, 4, 4.15), plan = seg(t, 4.05, 4.5);
      q(".dots").style.opacity = String(dots);
      lift(q(".plan1"), plan, 26);
      all(".st").forEach((el, i) => {
        el.style.opacity = String(seg(t, 4.2 + i * .09, 4.5 + i * .09));
        const d = seg(t, 6.6 + i * .8, 6.9 + i * .8);
        (el.firstElementChild as HTMLElement).style.setProperty("--d", d.toFixed(3));
        el.classList.toggle("busy", t > 6.1 + i * .8 && d === 0 && t < 9);
      });
      press(q(".fgo"), t, 5.9);
      const ok = seg(t, 5.98, 6.2);
      q(".fgo").style.opacity = String(1 - ok);
      lift(q(".said"), ok, 8);
      const open = seg(t, 6.4, 7) * (1 - out);
      q(".frest").style.opacity = String(1 - open);
      q(".doc").style.cssText = `transform:translateY(${((1 - open) * 105).toFixed(2)}%)`;
      q("h4").style.opacity = String(seg(t, 6.9, 7.2));
      all(".sheet .ln").forEach((el, i) => { el.style.transform = `scaleX(${seg(t, 7.1 + i * .32, 7.6 + i * .32).toFixed(3)})`; });
      lift(q(".mk"), seg(t, 8.1, 8.45), 10);
      q(".mk").style.setProperty("--m", seg(t, 9.2, 9.8, INOUT).toFixed(3));
      lift(q(".mk em"), seg(t, 9.6, 9.95), 8);
      lift(q(".ready"), seg(t, 8.9, 9.2), 8);
      press(q(".new"), t, 13.4);
      f.camera(q(".mk"), seg(t, 9.4, 10.4, INOUT) - seg(t, 12, 12.9, INOUT), f.slim ? 1.06 : 1.22);
      f.move(q(".cur"), t, [[0, null, .62, .7], [.3, null, .62, .7], [.9, ".box", .3, .6], [2.2, ".box", .3, .6], [2.65, ".send", .55, .6], [4.7, ".send", .55, .6], [5.75, ".fgo", .6, .62], [6.5, ".fgo", .6, .62], [7.4, null, .62, .7], [12.4, null, .62, .7], [13.2, f.slim ? ".send" : ".new", .6, .6], [13.9, f.slim ? ".send" : ".new", .6, .6], [14.8, null, .62, .7]]);
      f.mood(t < 3.3 ? "idle" : t < 4 ? "thinking" : t < 6 ? "asking" : t < 8.9 ? "thinking" : t < 13.4 ? "done" : "idle");
    },
  },
  // The browser: Shiba fills the form, you sign in, Shiba stops before the order.
  web: {
    wide: [600, 330], slim: [390, 330], length: 14, poster: 11,
    beats: [["Fill", 0, 3.2], ["Take over", 3.6, 5.2], ["Hand back", 7, 8], ["Ask", 9.2, 11]],
    html: () => `<div class="win web"><header><i></i><i></i><i></i><span>Supplier website, example</span></header><div class="page"><div class="form">
      <label>Item<b class="in a"><u></u></b></label><label>Delivery<b class="in b"><u></u></b></label><label>Password<b class="in c"><u></u></b></label><em class="order">Place order</em></div>
      <div class="goods"><i class="cloth"></i>${bar(80)}${bar(56)}</div></div><div class="ctl"><span class="who2"><u>Shiba is working</u><u>You are in control</u></span><em class="take"><u>Take over</u><u>Hand back</u></em></div>
      <div class="stop"><b>This places an order.</b><span>I stopped. Should I continue?</span></div></div>${cursor("paw", "Shiba")}${cursor("you")}`,
    draw(t, q, f) {
      const wipe = seg(t, 12.9, 13.4, INOUT), type = (sel: string, text: string, a: number, b: number) => { q(sel).textContent = text.slice(0, Math.round(text.length * seg(t, a, b, (p) => p))); };
      q(".form").style.cssText = `transform:translateY(${-wipe * 40}px);opacity:${1 - wipe}`;
      type(".a u", "Linen, 40 metres", .7, 1.6); type(".b u", "To Austin, by Friday", 2.1, 3); type(".c u", "••••••••", 5.7, 6.6);
      ([[".a", .5, 1.8], [".b", 1.9, 3.2], [".c", 5.5, 6.8]] as const).forEach(([s, a, b]) => q(s).classList.toggle("on", t > a && t < b));
      const mine = seg(t, 5.05, 5.3) - seg(t, 7.35, 7.6);
      f.stage.style.setProperty("--mine", mine.toFixed(3));
      press(q(".take"), t, 5); press(q(".take"), t, 7.3, true);
      const ask = seg(t, 9.5, 9.85) - seg(t, 12.7, 12.95);
      lift(q(".stop"), ask, 16);
      q(".order").classList.toggle("on", t > 9.1 && t < 12.8);
      f.camera(q(".stop"), seg(t, 9.6, 10.4, INOUT) - seg(t, 11.9, 12.7, INOUT), 1.1);
      f.move(q(".paw"), t, [[0, null, .5, .86], [.1, null, .5, .86], [.5, ".a", .5, .6], [1.6, ".a", .5, .6], [1.95, ".b", .5, .6], [3.2, ".b", .5, .6], [3.6, ".c", .7, .7], [7.8, ".c", .7, .7], [9, ".order", .7, .6], [12.9, ".order", .7, .6], [13.8, null, .5, .86]]);
      q(".paw").style.opacity = String(1 - mine * .65);
      f.move(q(".you"), t, [[0, null, 1.06, 1.06], [3.9, null, 1.06, 1.06], [4.85, ".take", .5, .6], [5.1, ".take", .5, .6], [5.6, ".c", .4, .6], [6.7, ".c", .4, .6], [7.2, ".take", .5, .6], [7.7, ".take", .5, .6], [8.7, null, 1.06, 1.06]]);
      f.mood(t < 3.4 ? "thinking" : t < 7.5 ? "asking" : t < 9.4 ? "thinking" : t < 12.8 ? "asking" : "idle");
    },
  },
  // A team chat thread.
  chat: {
    wide: [600, 330], slim: [390, 330], length: 12.5, poster: 9.6,
    beats: [["Ask", 0, 2.6], ["Plan", 3.4, 4.6], ["Approve", 4.8, 6.4], ["Result", 7.6, 9.6]],
    html: () => `<div class="win slk"><aside>${bar(70, "d")}${bar(46, "d")}<b># clients</b>${bar(58, "d")}${bar(64, "d")}${bar(40, "d")}</aside><div class="room"><div class="flow">
      <div class="ms m1"><i class="pic">M</i><p><b>Mina</b><span class="say1"></span></p></div>
      <div class="ms m2"><i class="pic">${crew({ coat: "marketing", head: true })}</i><p><b>Shiba Marketing</b>I plan three steps. Can I start?<span class="yes"><em class="fgo">Approve</em><em class="said">Approved by Mina</em></span></p></div>
      <div class="ms m3"><i class="pic">${crew({ coat: "marketing", head: true, state: "done" })}</i><p><b>Shiba Marketing</b><span class="att"><i></i>October report.docx<small>One number needs a source</small></span></p></div>
      </div></div></div>${cursor("you")}`,
    draw(t, q, f) {
      const out = seg(t, 11.4, 11.95, INOUT), text = "Can you make the client report for October?";
      lift(q(".m1"), seg(t, .3, .65) - out, 24);
      q(".say1").textContent = text.slice(0, Math.round(text.length * seg(t, .7, 2.1, (p) => p))) || " ";
      lift(q(".m2"), seg(t, 3.2, 3.6) - out, 24);
      press(q(".fgo"), t, 5.7);
      const ok = seg(t, 5.78, 6);
      q(".fgo").style.opacity = String(1 - ok); lift(q(".said"), ok, 8);
      lift(q(".m3"), seg(t, 7.7, 8.15) - out, 24);
      q(".flow").style.transform = `translateY(${(-seg(t, 7.6, 8.2, INOUT) * f.gap(".m3", ".room") * (1 - out)).toFixed(1)}px)`;
      f.camera(q(".att"), seg(t, 8.2, 9, INOUT) - seg(t, 10.6, 11.4, INOUT), 1.1);
      f.move(q(".you"), t, [[0, null, .8, .9], [4.6, null, .8, .9], [5.55, ".fgo", .6, .62], [6.4, ".fgo", .6, .62], [7.3, null, .8, .9]]);
      f.mood(t < 3 ? "idle" : t < 5.8 ? "asking" : t < 7.7 ? "thinking" : t < 11.4 ? "done" : "idle");
    },
  },
};

const lift = (el: HTMLElement, p: number, far: number) => { el.style.opacity = Math.max(0, p).toFixed(3); el.style.transform = `translateY(${((1 - p) * far).toFixed(1)}px)`; };
const press = (el: HTMLElement, t: number, at: number, keep = false) => {
  const p = seg(t, at - .1, at, (x) => x) - seg(t, at + .04, at + .2, (x) => x);
  if (!keep || p) el.style.transform = `scale(${(1 - p * .07).toFixed(3)})`;
};


/** The whole film as markup. The clock then moves the same parts. */
export function renderFilm(spec: FilmSpec): string {
	const kind = KINDS[spec.kind], label = kind.beats.map((b) => b[0]).join(", ");
	return `<div class="plate" role="img" aria-label="Example film, in ${kind.beats.length} steps: ${label}."><div class="fstage" aria-hidden="true"><div class="cam">${kind.html(spec)}</div></div>${spec.kind === "job" ? `<div class="host" aria-hidden="true">${crew({ coat: spec.coat ?? "main" })}</div>` : ""}</div><div class="beats">${kind.beats.map((b) => `<button type="button"><i></i>${b[0]}</button>`).join("")}</div>`;
}

const FILMS = new Set<Film>();
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const held = () => document.hidden || document.documentElement.classList.contains("still");

function startFilm(root: HTMLElement): void {
	const spec = JSON.parse(root.dataset.film ?? "{}") as FilmSpec, kind = KINDS[spec.kind];
	const plate = root.querySelector<HTMLElement>(".plate"), stage = root.querySelector<HTMLElement>(".fstage"), cam = root.querySelector<HTMLElement>(".cam");
	if (!kind || !plate || !stage || !cam) return;
	root.classList.add("live");
	const one = new Map<string, HTMLElement>(), many = new Map<string, HTMLElement[]>();
	const q = ((s: string) => {
		let el = one.get(s);
		if (!el) {
			const found = cam.querySelector<HTMLElement>(s);
			if (!found) throw new Error(`film part ${s} is missing`);
			one.set(s, el = found);
		}
		return el;
	}) as Parts;
	q.all = (s) => {
		let list = many.get(s);
		if (!list) many.set(s, list = [...cam.querySelectorAll<HTMLElement>(s)]);
		return list;
	};
	const host = root.querySelector<SVGElement>(".host .crew"), buttons = [...root.querySelectorAll<HTMLButtonElement>(".beats button")];
	// Where a part sits on the stage, before any film motion.
	const spot = (el: HTMLElement) => {
		let x = 0, y = 0;
		for (let n: HTMLElement | null = el; n && n !== cam; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
		return { x, y, w: el.offsetWidth, h: el.offsetHeight };
	};
	const f: Film = {
		root, stage, spec, t: 0, seen: false, slim: false, size: kind.wide,
		gap: (a, b) => { const p = spot(q(a)), r = spot(q(b)); return Math.max(0, p.y + p.h + 18 - (r.y + Math.min(r.h, f.size[1] - r.y))); },
		mood: (s) => { if (host && host.dataset.state !== s) host.dataset.state = s; },
		camera: (el, p, zoom) => {
			const c = spot(el), k = 1 + (zoom - 1) * p, [w, h] = f.size;
			const x = Math.min(0, Math.max(w - w * k, w / 2 - (c.x + c.w / 2) * k)), y = Math.min(0, Math.max(h - h * k, h / 2 - (c.y + c.h / 2) * k));
			cam.style.transform = `translate(${(x * p).toFixed(1)}px,${(y * p).toFixed(1)}px) scale(${k.toFixed(4)})`;
		},
		// The pointer moves in a shallow arc between the named parts.
		move: (el, t, path) => {
			let i = path.findIndex((s) => s[0] > t);
			if (i < 0) i = path.length;
			const at = (s: Step): [number, number] => { if (!s[1]) return [f.size[0] * s[2], f.size[1] * s[3]]; const b = spot(q(s[1])); return [b.x + b.w * s[2], b.y + b.h * s[3]]; };
			const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i)];
			const p = a === b ? 1 : seg(t, a[0], b[0], INOUT), [ax, ay] = at(a), [bx, by] = at(b);
			const d = Math.hypot(bx - ax, by - ay), arc = Math.sin(Math.PI * p) * Math.min(46, d * .13);
			el.style.transform = `translate(${(ax + (bx - ax) * p + (d ? (by - ay) / d * arc : 0)).toFixed(1)}px,${(ay + (by - ay) * p - (d ? (bx - ax) / d * arc : 0)).toFixed(1)}px)`;
		},
		draw: () => {
			kind.draw(f.t, q, f);
			let now = 0;
			kind.beats.forEach((b, i) => { if (f.t >= b[1]) now = i; });
			buttons.forEach((b, i) => {
				const from = kind.beats[i][1], to = kind.beats[i + 1]?.[1] ?? kind.length;
				if (i === now) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
				(b.firstElementChild as HTMLElement).style.setProperty("--p", Math.min(1, Math.max(0, (f.t - from) / (to - from))).toFixed(3));
			});
		},
		run: (dt) => { f.t = (f.t + dt) % kind.length; f.draw(); },
	};
	const fit = () => {
		const w = plate.clientWidth;
		if (!w) return;
		f.slim = w < 560;
		f.size = f.slim ? kind.slim : kind.wide;
		root.classList.toggle("slim", f.slim);
		stage.style.cssText = `width:${f.size[0]}px;height:${f.size[1]}px;transform:scale(${(w / f.size[0]).toFixed(4)})`;
		plate.style.height = `${Math.round(f.size[1] * w / f.size[0])}px`;
		f.draw();
	};
	buttons.forEach((b, i) => { b.onclick = () => { f.t = kind.beats[i][calm() ? 2 : 1]; f.draw(); }; });
	if (calm()) f.t = kind.poster;
	fit();
	new ResizeObserver(fit).observe(plate);
	new IntersectionObserver((list) => { f.seen = list[list.length - 1].isIntersecting; wakeFilms(); }, { threshold: .15 }).observe(plate);
	void document.fonts?.ready.then(fit);
	FILMS.add(f);
}

let last = 0, going = false;
function tick(now: number): void {
	const dt = Math.min(.05, (now - last) / 1000);
	last = now;
	let any = false;
	FILMS.forEach((f) => {
		if (!f.root.isConnected) FILMS.delete(f);
		else if (f.seen) { any = true; f.run(dt); }
	});
	going = any && !held();
	if (going) requestAnimationFrame(tick);
}

/** Films run only on screen, in an open tab, and while motion is on. */
export function wakeFilms(): void {
	if (going || held() || calm()) return;
	going = true;
	last = performance.now();
	requestAnimationFrame(tick);
}

export function startFilms(): void {
	document.querySelectorAll<HTMLElement>("[data-film]:not(.live)").forEach(startFilm);
	document.addEventListener("visibilitychange", wakeFilms);
}
