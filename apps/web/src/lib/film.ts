// Short films of made-up product screens. One clock decides every frame, so a film can be
// paused, jumped or shown as a still, and always looks the same at the same second.
// `renderFilm` writes the markup on the server. `startFilms` runs the clock in the browser.
import { crew, type Coat, type CrewState } from "./crew.ts";

export type FilmKind = "job" | "web" | "chat" | "link" | "room" | "data" | "brain";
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
	/** How far the feed has scrolled, so the pointer lands on what people see. */
	scroll: number;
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
      <div class="talk"><p class="hello2">What should we do today?</p><div class="flow">
        <p class="fask">${s.ask}</p>
        <div class="reply"><span class="dots"><i></i><i></i><i></i></span><div class="plan1"><b>${s.title}</b><ol>${(s.plan ?? []).map(row).join("")}</ol><div class="yes"><em class="fgo">Approve</em><em class="said">Approved by you</em></div></div></div>
      </div><div class="box"><span class="typed"></span><i class="caret"></i><em class="send"><svg viewBox="0 0 16 16"><path d="M8 13V3M3.500 7.500L8 3l4.500 4.500"/></svg></em></div></div>
      <div class="side"><div class="frest">${bar(34)}${bar(62)}${bar(48)}</div><div class="doc"><header>${s.file}<em class="ready">Ready</em></header><div class="sheet"><h4>${s.head}</h4>${bar(94)}${bar(88)}${bar(61)}<p class="mk"><span>${s.flag}</span><em>${s.why}</em></p>${bar(91)}${bar(74)}</div></div></div>
    </div>${cursor()}`,
    draw(t, q, f) {
      const s = f.spec, out = seg(t, 13.5, 14.1, INOUT), all = q.all;
      const typed = seg(t, 1, 2.4, (p) => p), sent = seg(t, 2.8, 3.2);
      // The first screen of a new job is never empty.
      q(".hello2").style.opacity = String(Math.max(1 - seg(t, 2.6, 2.9), seg(t, 14.1, 14.6)));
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
  // Connecting one app: Shiba asks, you sign in, you choose what it may do, the job goes on.
  link: {
    wide: [1040, 540], slim: [390, 540], length: 14.5, poster: 11.6,
    beats: [["Shiba asks", 0, 2.4], ["You sign in", 3.4, 5], ["You choose", 6.4, 8.6], ["Work goes on", 9.6, 11.6]],
    html: () => `<div class="win lnk"><div class="lk1"><div class="ms"><i class="pic">${crew({ coat: "marketing", head: true })}</i><p><b>Shiba Marketing</b>I need the October notes from Google Drive.</p></div>
      <div class="lcard"><img src="/integration-logos/google-drive.svg" alt=""><span><b>Google Drive</b><small class="off">Not connected</small><small class="onn">Connected by you</small></span><em class="lgo">Connect</em><em class="lok"><svg viewBox="0 0 16 16"><path d="M3.500 8.500l3 3 6-7"/></svg></em></div>
      <div class="lrows"><div><span>Look for files</span><em class="t1">Ask me</em></div><div><span>Change a file</span><em class="t2 sel">Ask me</em></div></div>
      <em class="lres">Resume the job</em></div>
      <div class="lk2"><div class="rest2">${bar(40)}${bar(66)}${bar(52)}</div><div class="doc2"><header>october-report.docx</header><div class="sheet2"><h5>October in one page</h5>${bar(92)}${bar(84)}${bar(58)}${bar(88)}${bar(70)}</div></div></div>
      <div class="sign"><b>Sign in to Google</b><i class="fld"></i><i class="fld"></i><em class="sbtn">Allow</em><small>You do this. Shiba does not see your password.</small></div></div>${cursor("you")}`,
    draw(t, q, f) {
      const out = seg(t, 13.3, 13.9, INOUT), all = q.all;
      q(".lk1").style.cssText = `transform:translateY(${(-out * 60).toFixed(1)}px);opacity:${1 - out}`;
      lift(q(".ms"), seg(t, .2, .6), 24);
      lift(q(".lcard"), seg(t, .9, 1.3), 24);
      press(q(".lgo"), t, 3.1);
      const pop = seg(t, 3.4, 3.8) - seg(t, 5.7, 5.95);
      q(".sign").style.opacity = String(Math.max(0, pop));
      q(".sign").style.transform = `translateY(${((1 - pop) * 26).toFixed(1)}px) scale(${(.95 + .05 * pop).toFixed(3)})`;
      press(q(".sbtn"), t, 5.5);
      const ok = seg(t, 5.9, 6.2);
      q(".lgo").style.opacity = String(1 - ok); q(".off").style.opacity = String(1 - ok); q(".onn").style.opacity = String(ok); lift(q(".lok"), ok, 6);
      lift(q(".lrows"), seg(t, 6.4, 6.8), 20);
      q(".t2").classList.toggle("sel", t > 7.95);
      press(q(".t2"), t, 7.9);
      lift(q(".lres"), seg(t, 8.5, 8.85), 14);
      press(q(".lres"), t, 9.5);
      const open = seg(t, 9.8, 10.4) * (1 - out);
      q(".rest2").style.opacity = String(1 - open);
      q(".doc2").style.transform = `translateY(${((1 - open) * 108).toFixed(2)}%)`;
      q("h5").style.opacity = String(seg(t, 10.2, 10.5));
      all(".sheet2 .ln").forEach((el, i) => { el.style.transform = `scaleX(${seg(t, 10.4 + i * .28, 10.9 + i * .28).toFixed(3)})`; });
      f.camera(q(".lcard"), seg(t, 1.4, 2.2, INOUT) - seg(t, 8.8, 9.6, INOUT), f.slim ? 1.02 : 1.12);
      f.move(q(".you"), t, [[0, null, .8, .93], [1.9, null, .8, .93], [2.95, ".lgo", .55, .6], [4.2, ".lgo", .55, .6], [5.35, ".sbtn", .55, .6], [6.7, ".sbtn", .55, .6], [7.75, ".t2", .5, .6], [8.6, ".t2", .5, .6], [9.35, ".lres", .5, .6], [10, ".lres", .5, .6], [11, null, .8, .93]]);
      f.mood(t < .4 ? "idle" : t < 3.2 ? "asking" : t < 9.6 ? "idle" : t < 11.8 ? "thinking" : t < 13.3 ? "done" : "idle");
    },
  },
  // A team room: one conversation on two screens. One person hands the job over, everyone sees it.
  room: {
    wide: [1040, 540], slim: [390, 540], length: 16.5, poster: 12.2,
    beats: [["Talk", 0, 3.6], ["Hand it over", 3.9, 5.6], ["One yes", 5.8, 7.4], ["Everyone sees it", 9.2, 12.2]],
    html: () => {
      const dog = (state: CrewState = "idle"): string => `<i class="pic">${crew({ coat: "marketing", head: true, state })}</i>`;
      const feed = (): string => `<div class="feed"><div class="flow">
        <div class="ms r1"><i class="pic pa">A</i><p><b>Asha</b>The client wants the October numbers by Friday.</p></div>
        <div class="ms r2"><i class="pic pb">B</i><p><b>Ben</b>My notes are saved in this room.</p></div>
        <div class="ms r3"><i class="pic pa">A</i><p><b>Asha</b><span class="hand"><span>Asha → Marketing: write the October report</span><em class="hs" data-s="2"><u>Pending approval</u><u>Working</u><u>Reported</u></em></span></p></div>
        <div class="ms r4">${dog("done")}<p><b>Shiba Marketing</b><span class="att"><i></i>October report.docx<small>One number needs a source</small></span></p></div>
        <div class="ms r5"><i class="pic pb">B</i><p><b>Ben</b>I have that source. I will add it.</p></div></div></div>`;
      const who = (): string => `<span class="stack"><i class="pa">A</i><i class="pb">B</i><i class="pd">${crew({ coat: "marketing", head: true })}</i></span>`;
      return `<div class="win rm"><aside>${bar(64)}<span class="chn on"># client-report</span><span class="chn"># launch</span><span class="chn"># shop</span><small>In this room</small><span class="chn"><i class="pa">A</i>Asha</span><span class="chn"><i class="pb">B</i>Ben</span><span class="chn"><i class="pd">${crew({ coat: "marketing", head: true })}</i>Marketing</span></aside>
        <div class="rmain"><header><b># client-report</b>${who()}</header>${feed()}<p class="types"></p><div class="rfoot"><div class="rbox"><span>Message the room</span><em class="give">Hand to Marketing</em></div><div class="rask"><span>Start this job?</span><span class="yes"><em class="fgo">Approve</em><em class="said">Approved by Asha</em></span></div></div></div></div>
        <div class="phone"><header><b># client-report</b>${who()}</header>${feed()}<p class="types"></p></div>${cursor("you")}`;
    },
    draw(t, q, f) {
      const out = seg(t, 15.2, 15.8, INOUT), all = q.all;
      const show = (n: number, at: number): void => all(`.r${n}`).forEach((el, i) => lift(el, seg(t, at + i * .12, at + .4 + i * .12) - out, 22));
      show(1, .3); show(2, 2.9); show(3, 4.6); show(4, 9.2); show(5, 12.9);
      // The second screen is Ben's, and nobody sees a note about their own typing.
      const working = t > 6.8 && t < 9.2 ? "Shiba Marketing is working…" : "", typing = (t > 1.3 && t < 2.9) || (t > 11.4 && t < 12.9) ? "Ben is typing…" : "";
      all(".types").forEach((el, i) => { const say = working || (i ? "" : typing); if (el.textContent !== say) el.textContent = say; });
      press(q(".give"), t, 4.4);
      press(q(".fgo"), t, 6.5);
      // The approval has its own place under the chat. It is not a message.
      const ask = seg(t, 5, 5.4) - seg(t, 7.9, 8.3);
      lift(q(".rask"), ask, 14); q(".rbox").style.opacity = String(1 - ask);
      const ok = seg(t, 6.58, 6.8), done = seg(t, 9.2, 9.5);
      q(".fgo").style.opacity = String(1 - ok); lift(q(".said"), ok, 8);
      all(".hs").forEach((el) => { [1 - ok, ok * (1 - done), done].forEach((v, i) => { (el.children[i] as HTMLElement).style.opacity = v.toFixed(3); }); el.dataset.s = done ? "2" : ok ? "1" : "0"; });
      // Each screen scrolls by what its own feed hides.
      const boxes = all(".feed"), flows = all(".feed .flow");
      flows.forEach((flow, i) => {
        if (!boxes[i].offsetHeight) return;
        const need = (sel: string): number => { const el = all(sel)[i]; return Math.max(0, el.offsetTop + el.offsetHeight + 14 - boxes[i].clientHeight); };
        const a = need(".r3"), b = need(".r4"), c = need(".r5");
        const y = a * seg(t, 4.5, 5, INOUT) + (b - a) * seg(t, 9.1, 9.7, INOUT) + (c - b) * seg(t, 12.8, 13.4, INOUT);
        flow.style.transform = `translateY(${(-y * (1 - out)).toFixed(1)}px)`;
        if (!i) f.scroll = y * (1 - out);
      });
      const zoom = seg(t, 10, 10.9, INOUT) - seg(t, 13.6, 14.5, INOUT);
      if (!f.slim) q(".phone").style.transform = `scale(${(1 + zoom * .05).toFixed(4)})`;
      f.move(q(".you"), t, [[0, null, .5, .955], [3.5, null, .5, .955], [4.3, ".give", .5, .6], [5.1, ".give", .5, .6], [6.35, ".fgo", .55, .62], [7.2, ".fgo", .55, .62], [8.4, null, .5, .955]]);
      f.mood(t < 4.6 ? "idle" : t < 6.6 ? "asking" : t < 9.2 ? "thinking" : t < 15.2 ? "done" : "idle");
    },
  },
  // One question on a table: the answer comes with the rows it came from.
  data: {
    wide: [1040, 540], slim: [390, 600], length: 15.5, poster: 12,
    beats: [["Ask", 0, 2.6], ["Agree", 3, 4.6], ["Count", 5.8, 8], ["Prove", 9, 12]],
    html: () => {
      const rows = [["1 Oct", "Linen shirt", "$110"], ["2 Oct", "Wool socks", "$18"], ["2 Oct", "Linen shirt", "$110"], ["4 Oct", "Canvas bag", "$64"], ["5 Oct", "Linen shirt", "$220"], ["7 Oct", "Wool socks", "$36"], ["8 Oct", "Linen shirt", "none"], ["9 Oct", "Canvas bag", "$64"], ["11 Oct", "Linen shirt", "$110"]];
      return `<div class="win dt"><div class="dask"><p class="fask">Which product brought in the most in October?</p>
        <div class="dplan"><b>I add up the Total column.</b><span>Orders with no price stay out. Is that right?</span><div class="yes"><em class="fgo">Yes, count it</em><em class="said">Agreed by you</em></div></div>
        <div class="dans"><small>Linen shirt</small><strong>$4,180</strong><span class="proof">From 38 orders</span><span class="warn">2 orders have no price</span></div></div>
        <div class="dsheet"><header>orders-october.csv</header><div class="dtab"><div class="dr dh"><span>Date</span><span>Product</span><span>Total</span></div>${rows.map((r) => `<div class="dr" data-p="${r[1]}" data-n="${r[2] === "none" ? 1 : 0}">${r.map((c) => `<span>${c === "none" ? "" : c}</span>`).join("")}</div>`).join("")}</div>
        <div class="dchart"><b>October, by product</b>${[["Linen shirt", 100], ["Canvas bag", 58], ["Wool socks", 31]].map(([n, v]) => `<div><span>${n}</span><i><u data-v="${v}"></u></i></div>`).join("")}</div></div></div>${cursor("you")}`;
    },
    draw(t, q, f) {
      const out = seg(t, 14.2, 14.8, INOUT), all = q.all;
      q(".dask").style.opacity = String(1 - out);
      lift(q(".fask"), seg(t, .7, 1.1), 40);
      lift(q(".dplan"), seg(t, 2.8, 3.2), 24);
      press(q(".fgo"), t, 5.1);
      const ok = seg(t, 5.2, 5.4);
      q(".fgo").style.opacity = String(1 - ok); lift(q(".said"), ok, 8);
      const rows = all(".dtab .dr").slice(1);
      rows.forEach((el, i) => {
        const at = 5.8 + i * .2, hit = el.dataset.p === "Linen shirt";
        el.style.setProperty("--h", String(hit && el.dataset.n === "0" ? (seg(t, at, at + .25) * (1 - out)).toFixed(3) : 0));
        el.style.setProperty("--w", String(el.dataset.n === "1" ? (seg(t, at, at + .25) * (1 - out)).toFixed(3) : 0));
        el.style.opacity = String(hit ? 1 : 1 - .6 * seg(t, at, at + .25) * (1 - out));
      });
      lift(q(".dans"), seg(t, 5.9, 6.3), 24);
      q("strong").textContent = `$${Math.round(4180 * seg(t, 6, 8)).toLocaleString("en-US")}`;
      lift(q(".proof"), seg(t, 8.2, 8.5), 8); lift(q(".warn"), seg(t, 8.5, 8.8), 8);
      press(q(".proof"), t, 9);
      const up = seg(t, 9.1, 9.7) * (1 - out);
      q(".dchart").style.transform = `translateY(${((1 - up) * 170).toFixed(2)}%)`;
      all(".dchart u").forEach((el, i) => { el.style.transform = `scaleX(${seg(t, 9.4 + i * .15, 10.1 + i * .15).toFixed(3)})`; });
      f.camera(q(".dans"), seg(t, 6.2, 7, INOUT) - seg(t, 8.6, 9.3, INOUT), f.slim ? 1 : 1.14);
      const rest: [number, number] = f.slim ? [.9, .72] : [.5, .93];
      f.move(q(".you"), t, [[0, null, ...rest], [3.6, null, ...rest], [4.95, ".fgo", .6, .62], [5.8, ".fgo", .6, .62], [6.8, null, ...rest], [7.8, null, ...rest], [8.85, ".proof", .6, .6], [10, ".proof", .6, .6], [11.2, null, ...rest]]);
      f.mood(t < 2.8 ? "idle" : t < 5.2 ? "asking" : t < 8.2 ? "thinking" : t < 14.2 ? "done" : "idle");
    },
  },
  // The company brain: a found fact waits for a yes, then the record and the answer use it.
  brain: {
    wide: [1040, 540], slim: [390, 680], length: 15, poster: 10.4,
    beats: [["Found", 0, 2.4], ["You accept", 2.8, 4.7], ["Recorded", 5, 6.4], ["Used", 6.8, 10.4]],
    html: () => {
      const fact = (cls: string, label: string, value: string, from: string): string => `<p class="bfact ${cls}"><b>${label}:</b> ${value}<small>${from}</small></p>`;
      return `<div class="win br"><div class="bside"><div class="bfound"><small>Needs your review</small><p><b>Autumn launch</b> · Deadline: 14 November</p><small class="bfrom">Launch meeting notes · 28 October</small><div class="yes"><em class="fgo">Accept</em><em class="said">Accepted by you</em></div></div>
        <div class="btalk"><p class="fask">When is the autumn launch?</p><p class="bans"><b>14 November.</b><span class="proof">Launch meeting notes · 28 October</span></p></div></div>
        <div class="brec"><h5>Autumn launch</h5><small>Project</small><h6>Current facts</h6>${fact("bown", "Owner", "Ben", "Team plan · 2 October")}<div class="bswap">${fact("bold1", "Deadline", "7 November", "Team plan · 2 October")}${fact("bnew", "Deadline", "14 November", "Launch meeting notes · 28 October")}</div><div class="bpast"><h6>No longer true</h6>${fact("", "Deadline", "7 November", "Team plan · until 28 October")}</div></div></div>${cursor("you")}`;
    },
    draw(t, q, f) {
      const out = seg(t, 13.8, 14.4, INOUT), back = 1 - out;
      lift(q(".bfound"), seg(t, .4, .9) * back, 26);
      press(q(".fgo"), t, 3.9);
      const ok = seg(t, 4, 4.2);
      q(".fgo").style.opacity = String(1 - ok); lift(q(".said"), ok, 8);
      const moved = seg(t, 4.9, 5.4, INOUT) * back;
      q(".bold1").style.opacity = String(1 - moved);
      lift(q(".bnew"), moved, 18);
      lift(q(".bpast"), seg(t, 5.3, 5.8) * back, 18);
      lift(q(".fask"), seg(t, 7, 7.4) * back, 26);
      lift(q(".bans"), seg(t, 8.7, 9.1) * back, 20);
      lift(q(".proof"), seg(t, 9.3, 9.6) * back, 8);
      q(".bnew").style.setProperty("--h", String((seg(t, 9.3, 9.8) * back).toFixed(3)));
      const rest: [number, number] = f.slim ? [.9, .5] : [.42, .95];
      f.move(q(".you"), t, [[0, null, ...rest], [2.6, null, ...rest], [3.75, ".fgo", .55, .62], [4.7, ".fgo", .55, .62], [6, null, ...rest]]);
      f.mood(t < .6 ? "idle" : t < 4 ? "asking" : t < 5.6 ? "done" : t < 7.2 ? "idle" : t < 8.7 ? "thinking" : t < 13.6 ? "done" : "idle");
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


// These films leave room for a crew member beside the window.
const HOSTED: FilmKind[] = ["job", "link", "room", "data", "brain"];

/** The whole film as markup. The clock then moves the same parts. */
export function renderFilm(spec: FilmSpec): string {
	const kind = KINDS[spec.kind], label = kind.beats.map((b) => b[0]).join(", ");
	return `<div class="plate" role="img" aria-label="Example film, in ${kind.beats.length} steps: ${label}."><div class="fstage" aria-hidden="true"><div class="cam">${kind.html(spec)}</div></div>${HOSTED.includes(spec.kind) ? `<div class="host" aria-hidden="true">${crew({ coat: spec.coat ?? "main" })}</div>` : ""}</div><div class="beats" role="group" aria-label="Steps of the film">${kind.beats.map((b) => `<button type="button"><i></i>${b[0]}</button>`).join("")}</div>`;
}

const FILMS = new Set<Film>();
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("still");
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
		root, stage, spec, t: 0, seen: false, slim: false, size: kind.wide, scroll: 0,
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
			const at = (s: Step): [number, number] => { if (!s[1]) return [f.size[0] * s[2], f.size[1] * s[3]]; const b = spot(q(s[1])); return [b.x + b.w * s[2], b.y + b.h * s[3] - (q(s[1]).closest(".feed") ? f.scroll : 0)]; };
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
	// The first message is on the screen before the film rolls.
	f.t = calm() ? kind.poster : .8;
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
	going = any && !held() && !calm();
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
