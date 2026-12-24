import { crew } from '../crew.ts';
import { bar, cursor, lift, press, seg, type Ease, type Kind, type Step } from '../film-kit.ts';

// Outlines from Phosphor (MIT), the icon set that this site already uses.
const ICONS = {
	bell: 'M221.8 175.94c-5.55-9.56-13.8-36.61-13.8-71.94a80 80 0 1 0-160 0c0 35.34-8.26 62.38-13.81 71.94A16 16 0 0 0 48 200h40.81a40 40 0 0 0 78.38 0H208a16 16 0 0 0 13.8-24.06M128 216a24 24 0 0 1-22.62-16h45.24A24 24 0 0 1 128 216m-80-32c7.7-13.24 16-43.92 16-80a64 64 0 1 1 128 0c0 36.05 8.28 66.73 16 80Z',
	talk: 'M216 48H40a16 16 0 0 0-16 16v160a15.85 15.85 0 0 0 9.24 14.5A16.1 16.1 0 0 0 40 240a15.9 15.9 0 0 0 10.25-3.78l.09-.07L83 208h133a16 16 0 0 0 16-16V64a16 16 0 0 0-16-16m0 144H80a8 8 0 0 0-5.23 1.95L40 224V64h176ZM88 112a8 8 0 0 1 8-8h64a8 8 0 0 1 0 16H96a8 8 0 0 1-8-8m0 32a8 8 0 0 1 8-8h64a8 8 0 1 1 0 16H96a8 8 0 0 1-8-8',
	teams:
		'M64.12 147.8a4 4 0 0 1-4 4.2H16a8 8 0 0 1-7.8-6.17a8.35 8.35 0 0 1 1.62-6.93A67.8 67.8 0 0 1 37 117.51a40 40 0 1 1 66.46-35.8a3.94 3.94 0 0 1-2.27 4.18A64.08 64.08 0 0 0 64 144c0 1.28 0 2.54.12 3.8m182-8.91A67.76 67.76 0 0 0 219 117.51a40 40 0 1 0-66.46-35.8a3.94 3.94 0 0 0 2.27 4.18A64.08 64.08 0 0 1 192 144c0 1.28 0 2.54-.12 3.8a4 4 0 0 0 4 4.2H240a8 8 0 0 0 7.8-6.17a8.33 8.33 0 0 0-1.63-6.94Zm-89 43.18a48 48 0 1 0-58.37 0A72.13 72.13 0 0 0 65.07 212A8 8 0 0 0 72 224h112a8 8 0 0 0 6.93-12a72.15 72.15 0 0 0-33.74-29.93Z',
	date: 'M208 32h-24v-8a8 8 0 0 0-16 0v8H88v-8a8 8 0 0 0-16 0v8H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16M72 48v8a8 8 0 0 0 16 0v-8h80v8a8 8 0 0 0 16 0v-8h24v32H48V48Zm136 160H48V96h160z',
	call: 'm222.37 158.46l-47.11-21.11l-.13-.06a16 16 0 0 0-15.17 1.4a8 8 0 0 0-.75.56L134.87 160c-15.42-7.49-31.34-23.29-38.83-38.51l20.78-24.71c.2-.25.39-.5.57-.77a16 16 0 0 0 1.32-15.06v-.12L97.54 33.64a16 16 0 0 0-16.62-9.52A56.26 56.26 0 0 0 32 80c0 79.4 64.6 144 144 144a56.26 56.26 0 0 0 55.88-48.92a16 16 0 0 0-9.51-16.62M176 208A128.14 128.14 0 0 1 48 80a40.2 40.2 0 0 1 34.87-40a.6.6 0 0 0 0 .12l21 47l-20.67 24.74a6 6 0 0 0-.57.77a16 16 0 0 0-1 15.7c9.06 18.53 27.73 37.06 46.46 46.11a16 16 0 0 0 15.75-1.14a8 8 0 0 0 .74-.56L168.89 152l47 21.05h.11A40.21 40.21 0 0 1 176 208',
	file: 'm213.66 82.34l-56-56A8 8 0 0 0 152 24H56a16 16 0 0 0-16 16v176a16 16 0 0 0 16 16h144a16 16 0 0 0 16-16V88a8 8 0 0 0-2.34-5.66M160 51.31L188.69 80H160ZM200 216H56V40h88v48a8 8 0 0 0 8 8h48z',
	more: 'M140 128a12 12 0 1 1-12-12a12 12 0 0 1 12 12m56-12a12 12 0 1 0 12 12a12 12 0 0 0-12-12m-136 0a12 12 0 1 0 12 12a12 12 0 0 0-12-12',
	add: 'M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16m0 176H48V48h160zm-32-80a8 8 0 0 1-8 8h-32v32a8 8 0 0 1-16 0v-32H88a8 8 0 0 1 0-16h32V88a8 8 0 0 1 16 0v32h32a8 8 0 0 1 8 8',
	find: 'm229.66 218.34l-50.07-50.06a88.11 88.11 0 1 0-11.31 11.31l50.06 50.07a8 8 0 0 0 11.32-11.32M40 112a72 72 0 1 1 72 72a72.08 72.08 0 0 1-72-72',
	left: 'M165.66 202.34a8 8 0 0 1-11.32 11.32l-80-80a8 8 0 0 1 0-11.32l80-80a8 8 0 0 1 11.32 11.32L91.31 128Z',
	right:
		'm181.66 133.66l-80 80a8 8 0 0 1-11.32-11.32L164.69 128L90.34 53.66a8 8 0 0 1 11.32-11.32l80 80a8 8 0 0 1 0 11.32',
	down: 'm213.66 101.66l-80 80a8 8 0 0 1-11.32 0l-80-80a8 8 0 0 1 11.32-11.32L128 164.69l74.34-74.35a8 8 0 0 1 11.32 11.32',
	filter:
		'M200 136a8 8 0 0 1-8 8H64a8 8 0 0 1 0-16h128a8 8 0 0 1 8 8m32-56H24a8 8 0 0 0 0 16h208a8 8 0 0 0 0-16m-80 96h-48a8 8 0 0 0 0 16h48a8 8 0 0 0 0-16',
	plus: 'M224 128a8 8 0 0 1-8 8h-80v80a8 8 0 0 1-16 0v-80H40a8 8 0 0 1 0-16h80V40a8 8 0 0 1 16 0v80h80a8 8 0 0 1 8 8',
	video:
		'M251.77 73a8 8 0 0 0-8.21.39L208 97.05V72a16 16 0 0 0-16-16H32a16 16 0 0 0-16 16v112a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16v-25l35.56 23.71A8 8 0 0 0 248 184a8 8 0 0 0 8-8V80a8 8 0 0 0-4.23-7M192 184H32V72h160zm48-22.95l-32-21.33v-23.44L240 95Z',
	smile:
		'M128 24a104 104 0 1 0 104 104A104.11 104.11 0 0 0 128 24m0 192a88 88 0 1 1 88-88a88.1 88.1 0 0 1-88 88M80 108a12 12 0 1 1 12 12a12 12 0 0 1-12-12m96 0a12 12 0 1 1-12-12a12 12 0 0 1 12 12m-1.07 48c-10.29 17.79-27.4 28-46.93 28s-36.63-10.2-46.92-28a8 8 0 1 1 13.84-8c7.47 12.91 19.21 20 33.08 20s25.61-7.1 33.07-20a8 8 0 0 1 13.86 8',
	clip: 'M209.66 122.34a8 8 0 0 1 0 11.32l-82.05 82a56 56 0 0 1-79.2-79.21l99.26-100.72a40 40 0 1 1 56.61 56.55L105 193a24 24 0 1 1-34-34l83.3-84.62a8 8 0 1 1 11.4 11.22l-83.31 84.71a8 8 0 1 0 11.27 11.36L192.93 81A24 24 0 1 0 159 47L59.76 147.68a40 40 0 1 0 56.53 56.62l82.06-82a8 8 0 0 1 11.31.04',
	send: 'm231.87 114l-168-95.89a16 16 0 0 0-22.95 19.23L71.55 128l-30.63 90.67A16 16 0 0 0 56 240a16.15 16.15 0 0 0 7.93-2.1l167.92-96.05a16 16 0 0 0 .05-27.89ZM56 224a.6.6 0 0 0 0-.12L85.74 136H144a8 8 0 0 0 0-16H85.74L56.06 32.16A.5.5 0 0 0 56 32l168 95.83Z',
	style:
		'M87.24 52.59a8 8 0 0 0-14.48 0l-64 136a8 8 0 1 0 14.48 6.81L39.9 160h80.2l16.66 35.4a8 8 0 1 0 14.48-6.81ZM47.43 144L80 74.79L112.57 144ZM200 96c-12.76 0-22.73 3.47-29.63 10.32a8 8 0 0 0 11.26 11.36c3.8-3.77 10-5.68 18.37-5.68c13.23 0 24 9 24 20v3.22a42.76 42.76 0 0 0-24-7.22c-22.06 0-40 16.15-40 36s17.94 36 40 36a42.73 42.73 0 0 0 24-7.25a8 8 0 0 0 16-.75v-60c0-19.85-17.94-36-40-36m0 88c-13.23 0-24-9-24-20s10.77-20 24-20s24 9 24 20s-10.77 20-24 20',
	min: 'M224 128a8 8 0 0 1-8 8H40a8 8 0 0 1 0-16h176a8 8 0 0 1 8 8',
	max: 'M208 32H48a16 16 0 0 0-16 16v160a16 16 0 0 0 16 16h160a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16m0 176H48V48h160z',
	close:
		'M205.66 194.34a8 8 0 0 1-11.32 11.32L128 139.31l-66.34 66.35a8 8 0 0 1-11.32-11.32L116.69 128L50.34 61.66a8 8 0 0 1 11.32-11.32L128 116.69l66.34-66.35a8 8 0 0 1 11.32 11.32L139.31 128Z',
	photo:
		'M208 56h-27.72l-13.63-20.44A8 8 0 0 0 160 32H96a8 8 0 0 0-6.65 3.56L75.71 56H48a24 24 0 0 0-24 24v112a24 24 0 0 0 24 24h160a24 24 0 0 0 24-24V80a24 24 0 0 0-24-24m8 136a8 8 0 0 1-8 8H48a8 8 0 0 1-8-8V80a8 8 0 0 1 8-8h32a8 8 0 0 0 6.66-3.56L100.28 48h55.43l13.63 20.44A8 8 0 0 0 176 72h32a8 8 0 0 1 8 8ZM128 88a44 44 0 1 0 44 44a44.05 44.05 0 0 0-44-44m0 72a28 28 0 1 1 28-28a28 28 0 0 1-28 28',
	mic: 'M128 176a48.05 48.05 0 0 0 48-48V64a48 48 0 0 0-96 0v64a48.05 48.05 0 0 0 48 48M96 64a32 32 0 0 1 64 0v64a32 32 0 0 1-64 0Zm40 143.6V240a8 8 0 0 1-16 0v-32.4A80.11 80.11 0 0 1 48 128a8 8 0 0 1 16 0a64 64 0 0 0 128 0a8 8 0 0 1 16 0a80.11 80.11 0 0 1-72 79.6',
} as const;
type Icon = keyof typeof ICONS;
const icon = (name: Icon, size = 20): string =>
	`<svg class="t-i" viewBox="0 0 256 256" width="${size}" height="${size}"><path d="${ICONS[name]}"/></svg>`;

const FREE = '<u><svg viewBox="0 0 10 10"><path d="M2.700 5.200l1.700 1.700 3-3.600"/></svg></u>';
const face = (name: string): string =>
	`<i class="t-av t-${name.toLowerCase()}">${name[0]}${FREE}</i>`;
// Teams cuts the picture of a bot to a hexagon. A bot has one picture, so it does not change with the work.
const bot = (): string => `<i class="t-av t-bot">${crew({ coat: 'main', head: true })}</i>`;

const REPO = 'https://github.com/example/shop',
	TASK = 'Keep the draft on the settings page after a refresh.';
const ASK = ` ${REPO} ${TASK}`,
	ID = '3f9c2a7e-51d4-4b0e-9a86-c27d1e5b8f40',
	RUN = 'pr-publish:81d0c6f2-7be3-4f1a-a5d9-06e2b94c3a17';

const note = (cls: string, who: string, time: string, body: string, extra = ''): string =>
	`<div class="t-msg ${cls}">${who === 'Shiba' ? bot() : face(who)}<div class="t-body"><div class="t-name"><b>${who}</b><span>${time}</span>${extra}</div>${body}</div></div>`;
const text = (body: string): string => `<div class="t-text">${body}</div>`;
// The lines and the two buttons that apps/backend/src/channels/teams/connection.ts puts on a card.
const card = (n: number, lines: string[]): string =>
	`<div class="t-card c${n}">${lines.map((l) => `<div>${l}</div>`).join('')}<div class="t-acts"><em class="ok${n}">Approve</em><em>Reject</em></div></div>`;
const swap = (n: number, id: string, lines: string[]): string =>
	`<div class="t-swap">${card(n, lines)}<div class="t-text d${n}"><div>Approval ${id}</div><div>Approved by Asha, run starting.</div></div></div>`;
const edited = (n: number): string => `<span class="e${n}">Edited</span>`;

const mina = (cls: string, extra = ''): string =>
	note(cls, 'Mina', '10:24', text('The settings page loses my draft when I refresh it.'), extra);
const older =
	(): string => `<div class="t-post">${note('', 'Ben', '15:12', `<div class="t-bars">${bar(58)}${bar(33)}</div>`)}</div>
	<div class="t-post">${note('', 'Mina', '16:40', `<div class="t-bars">${bar(64)}${bar(81)}${bar(37)}</div>`)}</div><div class="t-day">Today</div>
	<div class="t-post">${note('', 'Asha', '09:52', `<div class="t-bars">${bar(72)}${bar(46)}</div>`)}</div>
	<div class="t-post">${note('', 'Ben', '10:08', `${text('The new size guide is live on every product page.')}<div class="t-chip">${icon('file')}Size guide.pdf</div>`, '<span class="t-like">❤️ 2</span>')}<div class="t-more"><i class="t-av t-mina">M</i><i class="t-av t-asha">A</i>2 replies from Mina and you</div></div>`;

const rail = (name: Icon, label: string, on = false): string =>
	`<div class="${on ? 't-on' : ''}">${icon(name, 22)}<span>${label}</span></div>`;

/** Microsoft Teams: one request, one approval card, one result, and a second card before the pull request. The names and the work are made up. */
export const teamsFilm: Kind = {
	wide: [1120, 640],
	slim: [390, 660],
	length: 16,
	poster: 11.9,
	beats: [
		['Ask', 0, 3],
		['Approve', 4, 5.8],
		['Work', 6.7, 8.3],
		['Result', 8.6, 11.9],
		['Publish', 12.1, 14.4],
	],
	html: () => `<div class="t-win">
		<div class="t-bar"><img src="/integration-logos/microsoft-teams.svg" alt="" width="22" height="21"><span class="t-nav">${icon('left', 16)}${icon('right', 16)}</span><span class="t-find">${icon('find', 16)}Search</span><span class="t-me">${icon('more')}${face('Asha')}</span><span class="t-ctl">${icon('min', 14)}${icon('max', 14)}${icon('close', 14)}</span></div>
		<div class="t-rail">${rail('bell', 'Activity')}${rail('talk', 'Chat')}${rail('teams', 'Teams', true)}${rail('date', 'Calendar')}${rail('call', 'Calls')}${rail('file', 'Files')}<div>${icon('more', 22)}</div>${rail('add', 'Apps')}</div>
		<div class="t-list"><div class="t-title"><b>Teams</b>${icon('filter')}${icon('plus')}</div>
			<div class="t-group">${icon('down', 10)}Your teams</div>
			<div class="t-team"><i class="t-tile">S</i><b>Shop</b></div><div class="t-ch">General</div><div class="t-ch t-new">Orders</div><div class="t-ch t-here">Website</div><div class="t-ch t-all">See all channels</div>
			<div class="t-team"><i class="t-tile t-two">O</i>${bar(44)}</div><div class="t-ch">${bar(38)}</div><div class="t-ch">${bar(56)}</div><div class="t-ch">${bar(30)}</div>
			<div class="t-team"><i class="t-tile t-three">P</i>${bar(58)}</div><div class="t-ch">${bar(47)}</div><div class="t-ch">${bar(34)}</div><div class="t-ch">${bar(52)}</div></div>
		<div class="t-main">
			<div class="t-head"><i class="t-tile">S</i><b>Website</b><span class="t-tab">Posts</span><span>Files</span>${icon('add')}<span class="t-meet">${icon('video')}Meet</span>${icon('more')}</div>
			<div class="t-status"><b class="t-clock">10:26</b><svg viewBox="0 0 70 14" width="70" height="14"><path d="M0 9h3v4H0zM5 7h3v6H5zM10 4h3v9h-3zM15 1h3v12h-3zM33 12.800l2.300-2.800a3.600 3.600 0 0 0-4.600 0zM28.900 7.800l1.200 1.500a4.800 4.800 0 0 1 5.800 0l1.200-1.500a6.600 6.600 0 0 0-8.200 0zM26.200 4.500l1.200 1.500a8.900 8.900 0 0 1 11.200 0l1.200-1.500a10.800 10.800 0 0 0-13.600 0zM50 1.500h15a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H50a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM68.300 5v4c1.600-.6 1.600-3.400 0-4z"/></svg></div>
			<div class="t-phone">${icon('left', 24)}<div><b>Website</b><span>Shop</span></div>${icon('video', 24)}${icon('more', 24)}</div>
			<div class="feed"><div class="t-flow">${older()}<div class="t-post">${mina('m1', '<span class="t-like t-up">👍 1</span>')}
				${note('m2', 'Asha', '10:26', text(`<b class="t-at">Shiba</b> <u>${REPO}</u> ${TASK}`))}
				${note('m3', 'Shiba', '10:26', swap(1, ID, ['Approval requested', `Repo: ${REPO}`, `Task: ${TASK}`, 'Publication requested. A separate approval is required after the changes are ready.', `approval ${ID}`]), edited(1))}
				<div class="r1">${note('m4', 'Shiba', '10:27', text("on it. opencode is starting on example/shop (main). i'll post updates here."))}
				${note('m5', 'Shiba', '10:41', text("<div>done. here's what changed in example/shop:</div><div>The settings page saves the draft as you type and restores it after a refresh.</div><div>2 files changed.</div>"))}
				${note('m6', 'Shiba', '10:43', swap(2, RUN, ['Approval requested', `Target: ${REPO}`, `Action: Publish pull request: ${TASK}`, 'Read-only review: The change stays inside the settings page.', 'External Action: Push this frozen snapshot and publish its pull request.']), edited(2))}
				<div class="r2">${note('m7', 'Shiba', '10:44', text(`Published the approved pull request: <u>${REPO}/pull/42</u>`))}</div></div></div></div>
				<div class="t-first">${older()}<div class="t-post">${mina('')}</div></div></div>
			<div class="t-foot"><div class="t-idle">${icon('plus')}<span class="t-field">Reply</span>${icon('photo', 24)}${icon('mic', 24)}</div>
				<div class="t-edit"><div class="t-box"><div class="t-line"><b class="t-pick"></b><span class="t-typed"></span><i class="t-caret"></i></div><div class="t-tools">${icon('style')}${icon('clip')}${icon('smile')}${icon('plus')}<em class="t-go">${icon('send')}</em></div></div></div></div>
		</div>
	</div>${cursor('you')}`,
	draw(t, q, f) {
		// The first state lies over the feed at the end of the loop, so the next loop starts on the same picture.
		q('.t-flow').style.opacity = (1 - seg(t, 15.1, 15.4, (p) => p)).toFixed(3);
		q('.t-first').style.opacity = seg(t, 15.3, 15.7, (p) => p).toFixed(3);

		// Asha writes the request in the reply box.
		const write = seg(t, 1.1, 1.4) - seg(t, 3.3, 3.6),
			sofar = Math.round((ASK.length + 6) * seg(t, 1.5, 2.9, (p) => p));
		q('.t-edit').style.opacity = write.toFixed(3);
		say(q('.t-pick'), sofar < 7 ? '@Shiba'.slice(0, sofar) : 'Shiba');
		q('.t-pick').classList.toggle('t-at', sofar > 6);
		say(q('.t-typed'), ASK.slice(0, Math.max(0, sofar - 6)));
		q('.t-caret').style.opacity = String(t > 1.3 && t < 3.2 ? 1 : 0);
		press(q('.t-go'), t, 3.2);

		// The decision takes the place of the card, as in the product.
		YES.forEach((at, i) => {
			const n = i + 1;
			press(q(`.ok${n}`), t, at);
			q(`.ok${n}`).style.setProperty(
				'--h',
				(seg(t, at - 0.5, at - 0.3) - seg(t, at + 0.5, at + 0.6)).toFixed(3),
			);
			q(`.c${n}`).style.opacity = (1 - seg(t, at + 0.05, at + 0.25)).toFixed(3);
			q(`.d${n}`).style.opacity = q(`.e${n}`).style.opacity = seg(t, at + 0.14, at + 0.4).toFixed(
				3,
			);
		});
		const cut = (n: number): number =>
				(q(`.c${n}`).parentElement?.offsetHeight ?? 0) - q(`.d${n}`).offsetHeight,
			cut1 = cut(1),
			cut2 = cut(2),
			shut = (at: number, i: number): number => seg(at, YES[i] + 0.15, YES[i] + 0.75, GLIDE);
		q('.r1').style.transform = `translateY(${(-cut1 * shut(t, 0)).toFixed(1)}px)`;
		q('.r2').style.transform = `translateY(${(-cut2 * shut(t, 1)).toFixed(1)}px)`;

		say(
			q('.t-clock'),
			t < 6.8 || t > 15.35
				? '10:26'
				: t < 8.7
					? '10:27'
					: t < 9.9
						? '10:41'
						: t < 13.1
							? '10:43'
							: '10:44',
		);
		lift(q('.t-up'), seg(t, 7.8, 8.1), 6);
		SEEN.forEach(([part, at]) => {
			q(part).style.opacity = seg(t, at, at + 0.45).toFixed(3);
		});

		// The feed always ends at the newest message, above the reply box.
		const flow = q('.t-flow'),
			low = (part: string): number => {
				let y = q(part).offsetHeight;
				for (
					let n: HTMLElement | null = q(part);
					n && n !== flow;
					n = n.offsetParent as HTMLElement | null
				)
					y += n.offsetTop;
				return y;
			};
		const first = low('.m1'),
			ends = SEEN.map(([part]) => low(part)),
			floor = q('.t-foot').offsetTop - q('.feed').offsetTop,
			tall = q('.t-edit').offsetHeight - q('.t-idle').offsetHeight;
		const scroll = (at: number): number => {
			const end = ends.reduce(
				(y, to, i) =>
					y + (to - (ends[i - 1] ?? first)) * seg(at, SEEN[i][1] - 0.05, SEEN[i][1] + 0.6, GLIDE),
				first,
			);
			return (
				end -
				cut1 * shut(at, 0) -
				cut2 * shut(at, 1) -
				floor +
				tall * (seg(at, 1.1, 1.4) - seg(at, 3.3, 3.6))
			);
		};
		flow.style.transform = `translateY(${(-scroll(t)).toFixed(1)}px)`;

		// The pointer stays where the press was while the card changes.
		f.scroll = t < 8 ? scroll(Math.min(t, YES[0])) : scroll(Math.min(t, YES[1])) + cut1;
		f.move(q('.you'), t, f.slim ? TOUCH : MOUSE);
		q('.you').style.opacity = f.slim
			? TAPS.reduce(
					(o, at) => o + seg(t, at - 0.3, at - 0.1) - seg(t, at + 0.15, at + 0.4),
					0,
				).toFixed(3)
			: '1';
	},
};

// The feed moves far when a card arrives, so it starts and stops softly.
const GLIDE: Ease = (p) => p * p * (3 - 2 * p);
const say = (el: HTMLElement, words: string): void => {
	if (el.textContent !== words) el.textContent = words;
};
// Every message after the first one, and the second when it arrives.
// The two moments when Asha presses Approve.
const YES = [5.95, 12.15] as const;
const SEEN = [
	['.m2', 3.35],
	['.m3', 4.1],
	['.m4', 6.8],
	['.m5', 8.7],
	['.m6', 9.9],
	['.m7', 13.1],
] as const;
const REST = [null, 0.93, 0.6] as const;
const MOUSE: Step[] = [
	[0, ...REST],
	[0.3, ...REST],
	[1, '.t-field', 0.3, 0.6],
	[2.3, '.t-field', 0.3, 0.6],
	[3.1, '.t-go', 0.6, 0.6],
	[3.6, '.t-go', 0.6, 0.6],
	[4.6, ...REST],
	[4.7, ...REST],
	[5.5, '.ok1', 0.86, 0.7],
	[6.5, '.ok1', 0.86, 0.7],
	[7.4, ...REST],
	[10.7, ...REST],
	[11.6, '.ok2', 0.86, 0.7],
	[12.8, '.ok2', 0.86, 0.7],
	[13.8, ...REST],
];
const TAPS = [1.05, 3.2, ...YES];
const TOUCH: Step[] = [
	[0, '.t-field', 0.5, 0.5],
	[1.6, '.t-field', 0.5, 0.5],
	[2.6, '.t-go', 0.5, 0.5],
	[4, '.t-go', 0.5, 0.5],
	[5.4, '.ok1', 0.84, 0.6],
	[7, '.ok1', 0.84, 0.6],
	[11.6, '.ok2', 0.84, 0.6],
	[14.5, '.ok2', 0.84, 0.6],
];
