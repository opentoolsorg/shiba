// The task board on the home page. Approve sends a job through Working to Done.
// The markup already holds every plan and column, so this file only moves and shows things.
import type { CrewState } from './crew.ts';
import { act, burst, play, quiet, SPRING, walkIn } from './site-motion.ts';

const POSES: CrewState[] = ['asking', 'thinking', 'done'];
const WORK_TIME = 2600;

export function initHomeBoard(root: ParentNode = document): void {
	const show = root.querySelector<HTMLElement>('[data-home-board]');
	if (!show) return;
	const columns = [...show.querySelectorAll<HTMLElement>('[data-column]')];
	const jobs = [...show.querySelectorAll<HTMLElement>('[data-task]')];
	const plans = [...show.querySelectorAll<HTMLElement>('[data-plan]')];
	const clear = show.querySelector<HTMLElement>('[data-plan-clear]');
	const waiting = plans.map((plan) => jobs.find((job) => job.dataset.task === plan.dataset.plan)).filter((job) => job instanceof HTMLButtonElement);
	if (columns.length !== POSES.length || !clear || waiting.length !== plans.length) return;
	const timers = new Set<ReturnType<typeof setTimeout>>();
	const hero = (coat = 'main') => root.querySelector(`[data-hero-crew="${coat}"] .crew`);
	const isIn = (job: Element, column: number) => columns[column].contains(job);

	/** Change the board, then let every job that moved fly from its old place to its new one. */
	const fly = (change: () => void) => {
		const before = jobs.map((job) => job.getBoundingClientRect());
		change();
		columns.forEach((column) => { column.querySelector('[data-count]')!.textContent = String(column.querySelectorAll('[data-task]').length); });
		jobs.forEach((job, i) => {
			const now = job.getBoundingClientRect(), dx = before[i].x - now.x, dy = before[i].y - now.y;
			if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
			const far = Math.abs(dx) > 40 || Math.abs(dy) > 120;
			job.style.position = 'relative';
			job.style.zIndex = far ? '5' : '1';
			const flight = play(job, far
				? [{ transform: `translate(${dx}px,${dy}px)` }, { transform: `translate(${dx * .9}px,${dy - 14}px) rotate(-3deg) scale(1.05)`, offset: .16 }, { transform: `translate(${dx * .35}px,${dy * .35 - 46}px) rotate(4deg) scale(1.07)`, offset: .6 }, { transform: 'translate(0,5px) scale(1.03,.95)', offset: .86 }, { transform: 'none' }]
				: [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: far ? 900 : 420, easing: far ? 'cubic-bezier(.45,.05,.3,1)' : SPRING });
			const land = () => { job.style.position = job.style.zIndex = ''; };
			if (flight) flight.onfinish = land; else land();
		});
	};
	const put = (job: HTMLElement, column: number) => {
		columns[column].append(job);
		job.querySelector('[data-note-text]')!.textContent = columns[column].dataset.note ?? '';
		act(job.querySelector('.crew'), POSES[column]);
		if (job instanceof HTMLButtonElement) job.disabled = column > 0;
	};
	/** On a phone the board is a row to swipe, so it moves to the column that changed. */
	const follow = (column: number) => {
		const board = columns[0].parentElement!;
		if (board.scrollWidth > board.clientWidth + 1) board.scrollTo({ left: columns[column].offsetLeft - columns[0].offsetLeft, behavior: quiet() ? 'auto' : 'smooth' });
	};
	/** Show the plan of one job, or "All clear" when no plan waits. */
	const open = (job: HTMLButtonElement | undefined, note = 'Nothing starts before your yes.') => {
		const next = job ? plans[waiting.indexOf(job)] : clear;
		// The pressed button is about to go, so the focus moves to the new plan.
		const move = [...plans, clear].some((plan) => plan !== next && plan.contains(document.activeElement));
		[...plans, clear].forEach((plan) => { plan.hidden = plan !== next; });
		waiting.forEach((other) => {
			other.classList.toggle('on', other === job);
			other.setAttribute('aria-pressed', String(other === job));
		});
		const held = next.querySelector('[data-held]');
		if (held) held.textContent = note;
		if (move) next.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
		play(next.querySelector('.in'), [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.23,1,.32,1)' });
	};
	const sayClear = () => { show.querySelector('[data-clear-text]')!.textContent = waiting.every((job) => isIn(job, 2)) ? 'The work is in Done, ready for your check.' : 'The last job is in Working.'; };

	waiting.forEach((job, i) => {
		job.addEventListener('click', () => open(job));
		plans[i].querySelector('[data-no]')?.addEventListener('click', () => {
			plans[i].querySelector('[data-held]')!.textContent = 'OK. It waits here until you decide.';
			act(hero(job.dataset.coat), 'idle');
		});
		plans[i].querySelector<HTMLElement>('[data-yes]')?.addEventListener('click', (e) => {
			if (!isIn(job, 0)) return;
			burst(e.currentTarget as Element);
			act(hero(job.dataset.coat), 'thinking');
			fly(() => put(job, 1));
			follow(1);
			sayClear();
			open(waiting.find((other) => isIn(other, 0)), 'Next plan. The first job is now in Working.');
			const timer = setTimeout(() => {
				timers.delete(timer);
				act(hero(job.dataset.coat), 'done');
				fly(() => put(job, 2));
				follow(waiting.some((other) => isIn(other, 0)) ? 0 : 2);
				sayClear();
				if (waiting.every((other) => isIn(other, 2))) act(hero(), 'done');
			}, WORK_TIME);
			timers.add(timer);
		});
	});
	clear.querySelector('[data-reset]')?.addEventListener('click', () => {
		timers.forEach(clearTimeout);
		timers.clear();
		fly(() => { for (const job of waiting) put(job, 0); });
		follow(0);
		for (const job of [undefined, ...waiting]) act(hero(job?.dataset.coat), 'asking');
		open(waiting[0]);
	});

	// The crew walks in and stops on the board. Then the plan nods once, so the eye finds it.
	const holders = [...root.querySelectorAll<HTMLElement>('[data-hero-crew]')];
	[holders[1], holders[0], holders[2]].forEach((holder, i) => { if (holder) walkIn(holder, '62vw', i * 260); });
	play(plans[0], [{ transform: 'none' }, { transform: 'translateY(-12px)' }, { transform: 'none' }], { duration: 520, delay: 1800, easing: 'ease-in-out' });
}
