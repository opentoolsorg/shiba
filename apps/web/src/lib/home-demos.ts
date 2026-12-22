// The smaller demos on the home page: employee tabs, poses, permissions, prices and the night street.
import { crew, type Coat, type CrewState } from './crew.ts';
import { act, burst, play, quiet, SPRING } from './site-motion.ts';

const press = (group: Element, on: Element) => group.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(button === on)));

function initJobs(root: ParentNode): void {
	const box = root.querySelector('[data-home-jobs]');
	if (!box) return;
	const tabs = [...box.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
	const panels = tabs.map((tab) => box.querySelector<HTMLElement>(`#${tab.getAttribute('aria-controls')}`)!);
	let at = 0, timer: ReturnType<typeof setTimeout> | undefined;
	const open = (to: number) => {
		const next = (to + tabs.length) % tabs.length;
		if (next === at) return;
		clearTimeout(timer);
		act(panels[at].querySelector('.crew'), 'done');
		at = next;
		tabs.forEach((tab, i) => {
			tab.setAttribute('aria-selected', String(i === at));
			tab.tabIndex = i === at ? 0 : -1;
			panels[i].hidden = i !== at;
		});
		// On a phone the tabs are a row to swipe.
		const row = tabs[at].parentElement!;
		if (row.scrollWidth > row.clientWidth + 1) row.scrollTo({ left: tabs[at].offsetLeft - (row.clientWidth - tabs[at].offsetWidth) / 2, behavior: quiet() ? 'auto' : 'smooth' });
		if (quiet()) return;
		// The employee arrives, says what it did, then shows the file.
		const panel = panels[at], c = panel.querySelector('.crew');
		act(c, 'thinking');
		timer = setTimeout(() => { if ((c as SVGElement | null)?.dataset.state === 'thinking') act(c, 'done'); }, 1300);
		panel.querySelectorAll('.chat > *').forEach((el, i) => play(el, [{ transform: `translate(${i ? -24 : 24}px,34px) scale(.86)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: i * 200, easing: SPRING }));
		play(panel.querySelector('.who'), [{ transform: 'translateY(70%) scale(.8,.6)', opacity: 0 }, { transform: 'translateY(-9%) scale(.95,1.08)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }], { duration: 640, easing: 'ease-out' });
		panel.querySelectorAll('.bars i').forEach((el, i) => play(el, [{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 700, delay: 760 + i * 110, easing: 'cubic-bezier(.2,.9,.3,1)' }));
		panel.querySelectorAll('.lines div, .diff span').forEach((el, i) => play(el, [{ transform: 'translateX(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 300, delay: 760 + i * 90, easing: 'ease-out' }));
	};
	tabs.forEach((tab, i) => {
		tab.addEventListener('click', () => open(i));
		tab.addEventListener('keydown', (e) => {
			const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
			if (to === undefined) return;
			e.preventDefault();
			open(to);
			tabs[at].focus();
		});
	});
}

function initControl(root: ParentNode): void {
	const box = root.querySelector('[data-home-control]');
	const pose = box?.querySelector<HTMLElement>('[data-pose]'), mood = box?.querySelector<HTMLElement>('[data-mood]');
	if (!box || !pose || !mood) return;
	const drawn = () => mood.querySelector<SVGElement>('.crew');
	let state: CrewState = 'asking';
	box.querySelectorAll<HTMLButtonElement>('button[data-state]').forEach((button) => button.addEventListener('click', () => {
		state = button.dataset.state as CrewState;
		press(button.parentElement!, button);
		act(drawn(), state);
		box.querySelector('[data-mood-text]')!.textContent = button.dataset.text ?? '';
	}));
	box.querySelectorAll<HTMLButtonElement>('button[data-coat]').forEach((button) => button.addEventListener('click', () => {
		const coat = button.dataset.coat as Coat;
		press(button.parentElement!, button);
		mood.innerHTML = crew({ coat, state });
		mood.setAttribute('aria-label', `Pet ${button.textContent?.trim()}`);
		pose.style.background = `var(--tint-${coat})`;
		play(drawn(), [{ transform: 'scale(1.1,.84)' }, { transform: 'scale(.94,1.08)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
	}));
	const poses: Record<string, CrewState> = { Ask: 'asking', Auto: 'done', Off: 'idle' };
	box.querySelectorAll<HTMLButtonElement>('button[data-level]').forEach((button) => button.addEventListener('click', () => {
		press(button.parentElement!, button);
		box.querySelector('[data-level-text]')!.textContent = button.dataset.text ?? '';
		act(box.querySelector('[data-level-crew] .crew'), poses[button.dataset.level ?? 'Off']);
	}));
}

/** The prices count up once. The real price is in the markup before and after. */
function initPrices(root: ParentNode): void {
	if (!('IntersectionObserver' in window)) return;
	const eye = new IntersectionObserver((list) => list.forEach((seen) => {
		if (!seen.isIntersecting) return;
		eye.unobserve(seen.target);
		const full = Number(seen.target.textContent), from = performance.now();
		if (quiet() || !full) return;
		const tick = (now: number) => {
			const k = Math.min(1, Math.max(0, (now - from) / 900));
			seen.target.textContent = String(Math.round(full * (1 - (1 - k) ** 3)));
			if (k < 1) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	}), { threshold: .6 });
	root.querySelectorAll('[data-price]').forEach((el) => eye.observe(el));
}

function initNight(root: ParentNode): void {
	const night = root.querySelector<HTMLElement>('[data-home-night]');
	const light = night?.querySelector<HTMLButtonElement>('[data-light]'), text = night?.querySelector<HTMLElement>('[data-night-text]');
	if (!night || !light || !text) return;
	light.addEventListener('click', () => {
		const on = night.classList.toggle('lit');
		if (on) burst(light);
		light.textContent = on ? 'Turn them off' : 'Approve';
		text.textContent = (on ? text.dataset.lit : text.dataset.wait) ?? '';
		// The light runs from left to right, and each one hops when it arrives.
		night.querySelectorAll<HTMLElement>('[data-rest]').forEach((pet, i) => setTimeout(() => {
			if (night.classList.contains('lit') === on) act(pet.querySelector('.crew'), on ? 'done' : pet.dataset.rest as CrewState);
		}, on && !quiet() ? 700 + i * 230 : 0));
	});
}

export function initHomeDemos(root: ParentNode = document): void {
	initJobs(root);
	initControl(root);
	initPrices(root);
	initNight(root);
}
