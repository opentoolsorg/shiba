// The four screens under the hero: a live Shiba room, Slack, Microsoft Teams and Discord.
import { play, walkIn } from './site-motion.ts';
import { initTabs } from './tabs.ts';

export function initHomeBoard(root: ParentNode = document): void {
	// The crew walks in and stops on the panel.
	const holders = [...root.querySelectorAll<HTMLElement>('[data-hero-crew]')];
	[holders[1], holders[0], holders[2]].forEach((holder, i) => {
		if (holder) walkIn(holder, '62vw', i * 260);
	});

	const show = root.querySelector<HTMLElement>('[data-home-board]');
	if (!show) return;
	const tabs = initTabs(show, (panel) => {
		const film = panel.querySelector('[data-film]');
		film?.dispatchEvent(new CustomEvent('film:start'));
		play(
			film,
			[
				{ transform: 'translateY(14px)', opacity: 0 },
				{ transform: 'none', opacity: 1 },
			],
			{ duration: 320, easing: 'cubic-bezier(.23,1,.32,1)' },
		);
	});
	// Each film hands over to the next one, until a person takes over.
	let chosen = false;
	for (const event of ['pointerdown', 'keydown', 'focusin'])
		show.addEventListener(
			event,
			() => {
				chosen = true;
			},
			{ once: true },
		);
	show.querySelectorAll('[data-film]').forEach((film) =>
		film.addEventListener('film:end', () => {
			if (!chosen) tabs.next();
		}),
	);
}
