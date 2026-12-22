// The shared menu and the shared motion switch. Listeners sit on the document, so they
// keep working when the docs swap the page without a full load.
const DESK = '(min-width: 981px)';
const nav = () => document.querySelector<HTMLElement>('[data-site-head]');
const tops = () => [...(nav()?.querySelectorAll<HTMLButtonElement>('[data-menu]') ?? [])];
const isDesk = () => matchMedia(DESK).matches;
let timer: ReturnType<typeof setTimeout> | undefined;

function openMenu(button: HTMLButtonElement | null): void {
	clearTimeout(timer);
	const head = nav();
	if (!head) return;
	// Moving from one open menu to the next is instant. Only the first one fades in.
	head.classList.toggle('swap', !!button && tops().some((b) => b.getAttribute('aria-expanded') === 'true'));
	tops().forEach((b) => b.setAttribute('aria-expanded', String(b === button)));
}

function drawer(open: boolean): void {
	const head = nav();
	if (!head) return;
	head.classList.toggle('open', open);
	head.querySelector('[data-burger]')?.setAttribute('aria-expanded', String(open));
	document.documentElement.classList.toggle('lock', open);
	document.querySelectorAll<HTMLElement>('main, footer, .skip-link, .dbar, .drail, .brand2, .quick').forEach((el) => { el.inert = open; });
	// The group of the page you are on is open already.
	openMenu(open ? tops().find((b) => b.hasAttribute('data-on')) ?? null : null);
}

let bound = false;
export function initSiteShell(onMotion?: () => void): void {
	if (bound) return;
	bound = true;
	const root = document.documentElement;
	const paintPause = () => document.querySelectorAll<HTMLButtonElement>('[data-pause]').forEach((b) => { b.textContent = root.classList.contains('still') ? 'Play motion' : 'Pause motion'; });
	try { root.classList.toggle('still', localStorage.getItem('shiba-motion') === 'off'); } catch { /* No storage: motion stays on. */ }
	paintPause();

	document.addEventListener('click', (e) => {
		const el = e.target as Element, menu = el.closest<HTMLButtonElement>('[data-menu]'), head = nav();
		if (menu) {
			const mouse = e.detail > 0 && isDesk() && matchMedia('(hover: hover)').matches;
			openMenu(menu.getAttribute('aria-expanded') === 'true' && !mouse ? null : menu);
			// In the panel, show as much of the group as fits, and always its name.
			if (!isDesk()) [menu.parentElement, menu].forEach((el) => el?.scrollIntoView({ block: 'nearest' }));
		} else if (el.closest('[data-burger]')) drawer(!head?.classList.contains('open'));
		else if (el.closest('[data-pause]')) {
			const off = root.classList.toggle('still');
			try { localStorage.setItem('shiba-motion', off ? 'off' : 'on'); } catch { /* It still works for this page. */ }
			paintPause();
			onMotion?.();
		} else if (head?.classList.contains('open') && (el === head || !head.contains(el))) drawer(false);
		else if (!head?.contains(el)) openMenu(null);
		else if (el.closest('a')) drawer(false);
	});
	const hover = (e: PointerEvent, open: boolean) => {
		if (e.pointerType !== 'mouse' || !isDesk()) return;
		const item = (e.target as Element).closest?.('[data-site-head] li');
		if (!item || item.contains(e.relatedTarget as Node | null)) return;
		clearTimeout(timer);
		timer = setTimeout(() => openMenu(open ? item.querySelector<HTMLButtonElement>('[data-menu]') : null), open ? 70 : 200);
	};
	document.addEventListener('pointerover', (e) => hover(e, true));
	document.addEventListener('pointerout', (e) => hover(e, false));
	document.addEventListener('keydown', (e) => {
		const menu = (e.target as Element).closest?.<HTMLButtonElement>('[data-menu]');
		if (e.key === 'ArrowDown' && menu) {
			e.preventDefault();
			openMenu(menu);
			menu.parentElement?.querySelector<HTMLElement>('.pane a')?.focus();
		}
		if (e.key !== 'Escape') return;
		const open = tops().find((b) => b.getAttribute('aria-expanded') === 'true');
		if (open) { openMenu(null); open.focus(); }
		else if (nav()?.classList.contains('open')) { drawer(false); nav()?.querySelector<HTMLElement>('[data-burger]')?.focus(); }
	});
	document.addEventListener('focusin', (e) => { if (isDesk() && !nav()?.contains(e.target as Node)) openMenu(null); });
	matchMedia(DESK).addEventListener('change', () => drawer(false));
	document.addEventListener('astro:page-load', () => { drawer(false); paintPause(); });
}
