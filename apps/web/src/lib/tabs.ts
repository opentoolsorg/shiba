/** Tabs with arrow keys. All panels are in the markup, and `onOpen` runs after a change. */
export function initTabs(
	box: Element,
	onOpen?: (panel: HTMLElement, from: HTMLElement) => void,
): { open(to: number): void; next(): void } {
	const tabs = [...box.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
	const panels = tabs.map(
		(tab) => box.querySelector<HTMLElement>(`#${tab.getAttribute('aria-controls')}`)!,
	);
	let at = 0;
	const open = (to: number) => {
		const next = (to + tabs.length) % tabs.length,
			from = panels[at];
		if (next === at) return;
		at = next;
		tabs.forEach((tab, i) => {
			tab.setAttribute('aria-selected', String(i === at));
			tab.tabIndex = i === at ? 0 : -1;
			panels[i].hidden = i !== at;
		});
		// On a phone the tabs are a row to swipe.
		const row = tabs[at].parentElement!;
		if (row.scrollWidth > row.clientWidth + 1)
			row.scrollTo({
				left: tabs[at].offsetLeft - (row.clientWidth - tabs[at].offsetWidth) / 2,
				behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
			});
		onOpen?.(panels[at], from);
	};
	tabs.forEach((tab, i) => {
		tab.addEventListener('click', () => open(i));
		tab.addEventListener('keydown', (e) => {
			const to = {
				ArrowRight: at + 1,
				ArrowDown: at + 1,
				ArrowLeft: at - 1,
				ArrowUp: at - 1,
				Home: 0,
				End: tabs.length - 1,
			}[e.key];
			if (to === undefined) return;
			e.preventDefault();
			open(to);
			tabs[at].focus();
		});
	});
	return { open, next: () => open(at + 1) };
}
