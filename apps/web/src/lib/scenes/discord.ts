import { crew } from '../crew.ts';
import { bar, cursor, INOUT, type Kind, lift, press, seg } from '../film-kit.ts';

// When each message arrives, in seconds, and the two moments when Asha presses Approve.
const SENT = 3.1,
	ARRIVES = [SENT, 3.9, 6.6, 8.6, 10, 13.1] as const,
	YES = [5.8, 12.1] as const;

const ICONS = {
	hash: 'M9.500 4 7.500 20M16.500 4l-2 16M4.500 9h16M3.500 15h16',
	voice: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500ZM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
	bell: 'M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15ZM10 20.500h4',
	pin: 'M9 4h6l-.700 6 2.700 3H7l2.700-3ZM12 13v7',
	people: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 19.500c0-3.300 2.700-5.500 6.500-5.500s6.500 2.200 6.500 5.500ZM16 4.300a3.500 3.500 0 0 1 0 6.400M18 14.500c2.200.800 3.500 2.600 3.500 5',
	find: 'M16 16l4.500 4.500M18 10.500a7.500 7.500 0 1 0-15 0 7.500 7.500 0 0 0 15 0Z',
	plus: 'M12 7v10M7 12h10M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0Z',
	smile: 'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0ZM9 9.500v.500M15 9.500v.500M8 14c1 1.700 2.400 2.500 4 2.500s3-.800 4-2.500',
	mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3ZM5.500 12a6.500 6.500 0 0 0 13 0M12 18.500V21',
	gear: 'M15.500 12a3.500 3.500 0 1 0-7 0 3.500 3.500 0 0 0 7 0ZM12 2.500l2 2.700 3.300-.600.600 3.300 3 1.600-1.500 2.500 1.500 2.500-3 1.600-.600 3.300-3.300-.600-2 2.700-2-2.700-3.300.600-.600-3.300-3-1.600L4.600 12 3.100 9.500l3-1.600.600-3.300 3.300.600Z',
	down: 'M6 9.500l6 6 6-6',
	back: 'M14.500 5.500 8 12l6.500 6.500',
} as const;
const icon = (name: keyof typeof ICONS): string =>
	`<svg class="dc-ic" viewBox="0 0 24 24"><path d="${ICONS[name]}"/></svg>`;

type Who = 'Asha' | 'Ben' | 'Mina' | 'Shiba';
const face = (who: Who): string =>
	`<i class="dc-av dc-${who.toLowerCase()}">${who === 'Shiba' ? crew({ head: true }) : who[0]}</i>`;
const APP = '<em class="dc-app">APP</em>';
const msg = (cls: string, who: Who, time: string, body: string, above = ''): string =>
	`<div class="dc-msg ${cls}">${above}${face(who)}<div class="dc-body"><div class="dc-by"><b class="dc-n-${who.toLowerCase()}">${who}</b>${who === 'Shiba' ? APP : ''}<time>${time}</time></div>${body}</div></div>`;
const text = (body: string): string => `<div class="dc-text">${body}</div>`;
const at = (name: string): string => `<span class="dc-at">@${name}</span>`;

const REPO = 'https://github.com/example/shop',
	TASK = 'Show the delivery date on the product page.',
	ASK = ` ${TASK} ${REPO}`;
// The lines and the two buttons that apps/backend/src/discord.ts posts. The buttons go away with the decision.
const card = (n: number, lines: string[]): string =>
	`${text(lines.join('<br>'))}<div class="dc-end"><div class="dc-btns c${n}"><span class="ok${n}">Approve</span><span>Reject</span></div><div class="dc-text d${n}">Approved by ${at('Asha')} — run starting. <small>(edited)</small></div></div>`;
const reply = `<div class="dc-reply">${face('Asha')}<b>@Asha</b><span>${at('Shiba')}${ASK}</span></div>`;

const channel = (name: string, cls = ''): string =>
	`<div class="dc-ch ${cls}">${icon('hash')}${name}</div>`;
const member = (who: Who, more = ''): string =>
	`<div class="dc-mem">${face(who)}<b class="dc-n-${who.toLowerCase()}">${who}</b>${more}</div>`;

/** Discord: one request, one approval, one result, and a second approval before the pull request. The names and the work are made up. */
export const discordFilm: Kind = {
	wide: [1120, 640],
	slim: [390, 660],
	length: 16,
	poster: 14.4,
	beats: [
		['Ask', 0, 3.4],
		['Approve', 3.9, 5.6],
		['Work', 6.3, 8.4],
		['Result', 8.6, 11.6],
		['Publish', 12, 14.4],
	],
	html: () => `<div class="dc-win">
	<div class="dc-rail"><i class="dc-logo"><img src="/integration-logos/discord-icon.svg" alt="" width="24" height="19"></i><u></u><i class="dc-here">S</i><i>O</i><i>P</i><i class="dc-add">+</i></div>
	<div class="dc-list"><div class="dc-head"><b>Shop</b>${icon('down')}</div>
		<div class="dc-sec">${icon('down')}Text channels</div>${channel('announcements')}${channel('orders', 'dc-new')}${channel('website', 'dc-on')}${channel('stores')}
		<div class="dc-sec">${icon('down')}Voice channels</div><div class="dc-ch">${icon('voice')}Standup</div>
		<div class="dc-me">${face('Asha')}<div><b>Asha</b><small>Online</small></div>${icon('mic')}${icon('gear')}</div></div>
	<div class="dc-main"><div class="dc-head"><span class="dc-back">${icon('back')}</span>${icon('hash')}<b>website</b><span class="dc-topic">Changes to the shop</span><span class="dc-tools">${icon('bell')}${icon('pin')}${icon('people')}</span><span class="dc-find">Search Shop${icon('find')}</span></div>
		<div class="feed"><div class="dc-flow">
			${msg('', 'Ben', '10:02', `<div class="dc-bars">${bar(62)}${bar(41)}</div>`)}
			${msg('', 'Mina', '10:15', `<div class="dc-bars">${bar(74)}</div>`)}
			${msg('', 'Ben', '10:21', text('The new photos are live on every product page.'))}
			${msg('m0', 'Mina', '10:24', text('People ask us each day when their order arrives.'))}
			${msg('m1', 'Asha', '10:26', text(`${at('Shiba')}${ASK}`))}
			${msg('m2', 'Shiba', '10:26', card(1, ['Approval requested', `Repo: ${REPO}`, `Task: ${TASK}`, 'Publication requested. A separate approval is required after the changes are ready.', 'approval 7c1e52d0-9a4b-4f3e-8d26-b05f19ce7a31']), reply)}
			${msg('m3', 'Shiba', '10:27', text("on it. opencode is starting on example/shop (main). i'll post updates here."))}
			${msg('m4', 'Shiba', '10:41', text("done. here's what changed in example/shop:<br>Each product page shows the delivery date below the price.<br>3 files changed."))}
			${msg('m5', 'Shiba', '10:42', card(2, ['Approval requested', `Target: ${REPO}`, `Action: Publish pull request: ${TASK}`, 'Read-only review: The change stays inside the product page.', 'External Action: Push this frozen snapshot and publish its pull request.']))}
			${msg('m6', 'Shiba', '10:43', text(`Published the approved pull request: <span class="dc-link">${REPO}/pull/58</span>`))}
		</div></div>
		<div class="dc-foot"><div class="dc-box">${icon('plus')}<span class="dc-line"><span class="dc-hint">Message #website</span><span class="dc-typed"><b class="dc-pick"></b><span class="dc-rest"></span><i class="dc-caret"></i></span></span>${icon('smile')}</div></div></div>
	<div class="dc-members"><div class="dc-sec">Online — 3</div>${member('Asha')}${member('Ben')}${member('Mina')}<div class="dc-sec">Apps — 1</div>${member('Shiba', APP)}</div>
</div>${cursor('you')}`,
	draw(t, q, f) {
		q('.dc-flow').style.opacity = (
			1 -
			seg(t, 15.2, 15.5, INOUT) +
			seg(t, 15.6, 15.95, INOUT)
		).toFixed(3);
		// After the short fade, every part shows its first state again.
		const s = t < 15.55 ? t : 0;

		// Asha writes the request. In the empty box, a hint shows.
		const sofar = s < SENT ? Math.round((ASK.length + 6) * seg(s, 1.3, 2.8, (p) => p)) : 0;
		say(q('.dc-pick'), '@Shiba'.slice(0, sofar));
		q('.dc-pick').classList.toggle('dc-at', sofar > 6);
		say(q('.dc-rest'), ASK.slice(0, Math.max(0, sofar - 6)));
		q('.dc-hint').style.opacity = sofar ? '0' : '1';
		q('.dc-caret').style.opacity = s > 1.1 && s < SENT ? '1' : '0';

		ARRIVES.forEach((from, i) => {
			lift(q(`.m${i + 1}`), seg(s, from, from + 0.35), 14);
		});
		YES.forEach((from, i) => {
			press(q(`.ok${i + 1}`), s, from);
			q(`.c${i + 1}`).style.opacity = (1 - seg(s, from + 0.08, from + 0.22)).toFixed(3);
			q(`.d${i + 1}`).style.opacity = seg(s, from + 0.2, from + 0.42).toFixed(3);
		});

		// The feed ends at the newest message.
		const end = (n: number): number =>
			q(`.m${n}`).offsetTop + q(`.m${n}`).offsetHeight + 16 - q('.feed').clientHeight;
		const y = ARRIVES.reduce(
			(sum, from, i) => sum + (end(i + 1) - end(i)) * seg(s, from - 0.05, from + 0.5, INOUT),
			end(0),
		);
		q('.dc-flow').style.transform = `translateY(${(-y).toFixed(1)}px)`;
		f.scroll = y;

		const rest = f.slim ? ([0.86, 0.6] as const) : ([0.7, 0.46] as const);
		f.move(q('.you'), s, [
			[0, null, ...rest],
			[0.3, null, ...rest],
			[1, '.dc-line', 0.2, 0.6],
			[3.3, '.dc-line', 0.2, 0.6],
			[4.2, null, ...rest],
			[4.6, null, ...rest],
			[5.5, '.ok1', 0.7, 0.7],
			[6.3, '.ok1', 0.7, 0.7],
			[7.2, null, ...rest],
			[10.9, null, ...rest],
			[11.8, '.ok2', 0.7, 0.7],
			[12.7, '.ok2', 0.7, 0.7],
			[13.6, null, ...rest],
		]);
		// A phone shows a finger, and only while it touches.
		const taps = [1, ...YES].reduce(
			(sum, tap) => sum + seg(s, tap - 0.3, tap - 0.1) - seg(s, tap + 0.15, tap + 0.4),
			0,
		);
		q('.you').style.opacity = f.slim ? taps.toFixed(3) : '1';
	},
};

const say = (el: HTMLElement, words: string): void => {
	if (el.textContent !== words) el.textContent = words;
};
