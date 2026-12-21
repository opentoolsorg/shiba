// One-off motion for marketing pages. Nothing here runs when a person asks for less motion
// or presses "Pause motion", and nothing is hidden while it waits, so no content can go missing.
import { COATS, type CrewState } from './crew';

export const SPRING = 'cubic-bezier(.2,1.5,.35,1)';
export const quiet = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('still');

export function play(el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
	return quiet() || !el?.animate ? null : el.animate(frames, { fill: 'backwards', ...options });
}

/** Change a crew member's pose, with a small squash so the change reads. */
export function act(el: Element | null | undefined, state: CrewState): void {
	const c = el as SVGElement | null | undefined;
	if (!c || c.dataset.state === state) return;
	c.dataset.state = state;
	if (state !== 'done') play(c, [{ transform: 'none' }, { transform: 'scale(1.1,.86)' }, { transform: 'scale(.94,1.08)' }, { transform: 'none' }], { duration: 460, easing: 'ease-out' });
}

const PAW = '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="16" rx="6" ry="5"/><circle cx="4.500" cy="10" r="2.600"/><circle cx="9.500" cy="5.500" r="2.600"/><circle cx="15" cy="5.500" r="2.600"/><circle cx="19.500" cy="10" r="2.600"/></svg>';

/** Paw prints fly out of a button after a yes. */
export function burst(from: Element): void {
	if (quiet() || !from.animate) return;
	const box = from.getBoundingClientRect(), inks = Object.values(COATS);
	for (let i = 0; i < 20; i += 1) {
		const paw = document.createElement('i'), angle = Math.PI * (1.05 + .9 * Math.random()), far = 90 + Math.random() * 130;
		paw.className = 'bit';
		paw.innerHTML = PAW;
		paw.style.fill = inks[i % inks.length];
		(from.closest('.site') ?? document.body).append(paw);
		const x = box.x + box.width / 2 - 9, y = box.y + box.height / 2 - 9, dx = Math.cos(angle) * far, dy = Math.sin(angle) * far, spin = Math.random() * 300 - 150;
		paw.animate([
			{ transform: `translate(${x}px,${y}px) scale(.2)`, opacity: 1, easing: 'cubic-bezier(.1,.8,.3,1)' },
			{ transform: `translate(${x + dx}px,${y + dy}px) rotate(${spin}deg) scale(1.1)`, opacity: 1, offset: .45, easing: 'cubic-bezier(.5,0,.9,.6)' },
			{ transform: `translate(${x + dx * 1.25}px,${y + dy + 190}px) rotate(${spin * 2}deg) scale(.7)`, opacity: 0 },
		], { duration: 1100 + Math.random() * 500 }).onfinish = () => paw.remove();
	}
}

/** A crew member walks to its place, then takes its pose. */
export function walkIn(holder: HTMLElement, from: string, delay = 0): void {
	const c = holder.querySelector<SVGElement>('.crew');
	if (!c || quiet() || !holder.animate) return;
	const pose = c.dataset.state as CrewState;
	c.dataset.state = 'idle';
	c.dataset.walk = '';
	holder.animate([{ transform: `translateX(${from})` }, { transform: 'none' }], { duration: 1300, delay, easing: 'cubic-bezier(.25,.4,.45,1)', fill: 'backwards' }).onfinish = () => {
		delete c.dataset.walk;
		act(c, pose);
	};
}

const RISE: [selector: string, far: number][] = [
	['.top h2, .top .lead, .faq h2, details', 34],
	['.facts > div, .prices article, .plans4 article, .bento article, .jobs button, .perm > div, .split3 > div, .cards3 article, .firsts article, .rows a, .roster article, .others a, .apps a, .stepsline div, .tile', 56],
	['.endcrew > *, .team > *', 130],
];

/** Start the motion that every marketing page shares. */
export function initSiteMotion(): void {
	const root = document.querySelector<HTMLElement>('main.site');
	if (!root) return;
	root.querySelectorAll<HTMLElement>('[data-walk-in]').forEach((el) => walkIn(el, '-46vw'));
	// Pressing a crew member pets it.
	root.addEventListener('click', (e) => {
		const c = (e.target as Element).closest('.pet')?.querySelector<SVGElement>('.crew');
		if (!c || c.dataset.state === 'love') return;
		const was = c.dataset.state as CrewState;
		act(c, 'love');
		setTimeout(() => { if (c.dataset.state === 'love') c.dataset.state = was; }, 1900);
	});
	// Their eyes follow a mouse.
	const looks = [...root.querySelectorAll<SVGElement>('.pet .look')];
	root.addEventListener('pointermove', (e) => {
		if (e.pointerType !== 'mouse' || quiet()) return;
		looks.forEach((look) => {
			const r = look.getBoundingClientRect();
			if (r.bottom < 0 || r.top > innerHeight) return;
			const dx = e.clientX - r.x - r.width / 2, dy = e.clientY - r.y - r.height / 2, d = Math.hypot(dx, dy) || 1;
			look.style.transform = `translate(${(dx / d * Math.min(7, d / 26)).toFixed(1)}px,${(dy / d * Math.min(4, d / 40)).toFixed(1)}px)`;
		});
	});
	if (!('IntersectionObserver' in window)) return;
	RISE.forEach(([pick, far]) => {
		const row = new Map<Element | null, number>();
		const eye = new IntersectionObserver((list) => list.forEach((seen) => {
			if (!seen.isIntersecting) return;
			eye.unobserve(seen.target);
			const n = row.get(seen.target.parentElement) ?? 0;
			row.set(seen.target.parentElement, n + 1);
			play(seen.target, [{ transform: `translateY(${far}px)` }, { transform: 'none' }], { duration: far > 100 ? 820 : 700, delay: Math.min(n, 6) * 70, easing: far > 100 ? SPRING : 'cubic-bezier(.23,1,.32,1)' });
		}), { rootMargin: '0px 0px 40px 0px' });
		root.querySelectorAll(pick).forEach((el) => { if (el.getBoundingClientRect().top > innerHeight) eye.observe(el); });
	});
}
