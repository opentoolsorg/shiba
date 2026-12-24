import { type Coat, type CrewState, crew } from '../crew.ts';
import { bar, cursor, INOUT, type Kind, lift, press, seg } from '../film-kit.ts';

type Person = 'asha' | 'ben' | 'mina';

// When each thing happens, in seconds.
const MINA_SAYS = 1.5,
	BEN_ASKS = 2.8,
	WORKING = 3.2,
	TASK = 3.7,
	REVIEW = 5.2,
	CHECK = 6.5,
	YES = 7.2,
	WORKS = 7.75,
	SHUT = 8.35;
const ANSWER = 8.9,
	RESULT = 10.1,
	THUMB = 12.05,
	BEN_REPLIES = 13.2,
	FADE = 15.1,
	RESET = 15.5;
/** What the line above the message box says, and from when to when. */
const TYPING = [
	['Mina is typing…', 0.2, MINA_SAYS],
	['Ben is typing…', 1.8, BEN_ASKS],
	['Marketing is working…', YES + 0.2, RESULT],
	['Ben is typing…', 12.35, BEN_REPLIES],
] as const;

// The icons of the Shiba app (Hugeicons), at one stroke weight.
const ICONS = {
	back: 'M15 6s-6 4.419-6 6 6 6 6 6',
	fwd: 'M9 6s6 4.419 6 6-6 6-6 6',
	down: 'M18 9s-4.419 6-6 6-6-6-6-6',
	find: 'M17 17l4 4M19 11a8 8 0 1 0-16 0 8 8 0 0 0 16 0',
	bell: 'M5.158 14.491C5.032 15.318 5.596 15.892 6.287 16.178c2.649 1.097 6.335 1.097 8.984 0h2.442c.691-.286 1.255-.860 1.129-1.687-.077-.508-.460-.931-.744-1.344-.372-.548-.409-1.145-.409-1.780C17.689 8.911 15.142 7 12 7s-5.689 1.911-5.689 4.367c0 .635-.037 1.232-.409 1.780-.284.413-.667.836-.744 1.344ZM9 19c.796.622 1.848 1 3 1s2.204-.378 3-1',
	bot: 'M12 5V3M8 5h8a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4ZM9 10v1M15 10v1M6 20.500c0-2.500 2.500-4.500 6-4.500s6 2 6 4.500Z',
	book: 'M12 6.500v14M12 6.500C10.500 4.800 7.500 4 3.500 4.200A1 1 0 0 0 2.500 5.200v12a1 1 0 0 0 1 1c4 0 6.800.700 8.500 2.300 1.700-1.600 4.500-2.300 8.500-2.300a1 1 0 0 0 1-1v-12a1 1 0 0 0-1-1C16.500 4 13.500 4.800 12 6.500Z',
	apps: 'M8.500 3.500h7v7h-7ZM3.500 13.500h7v7h-7ZM13.500 13.500h7v7h-7Z',
	moon: 'M21.500 14.078A8.557 8.557 0 0 1 9.922 2.500C5.668 3.497 2.500 7.315 2.500 11.873a9.627 9.627 0 0 0 9.627 9.627c4.558 0 8.376-3.168 9.373-7.422Z',
	help: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0ZM10 9a2 2 0 1 1 3.500 1.300c-.700.700-1.500 1.200-1.500 2.200M12 16v.010',
	gear: 'M15.500 12a3.500 3.500 0 1 0-7 0 3.500 3.500 0 0 0 7 0ZM12 2.500l2 2.700 3.300-.600.600 3.300 3 1.600-1.500 2.500 1.500 2.500-3 1.600-.600 3.300-3.300-.600-2 2.700-2-2.700-3.300.600-.600-3.300-3-1.600L4.600 12 3.100 9.500l3-1.600.600-3.300 3.300.600Z',
	plus: 'M12 4v16M20 12H4',
	shut: 'M19 19 5 5M19 5 5 19',
	send: 'M18 15s-4.419-6-6-6-6 6-6 6',
	link: 'M15 17h2a5 5 0 0 0 0-10h-2M9 17H7A5 5 0 0 1 7 7h2M8.500 12h7',
	people:
		'M18.500 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM8 11a3 3 0 1 1 0-6M14.500 14C9.813 14 7 16.500 7 19c0 1.105.84 2 1.875 2h11.250C21.160 21 22 20.105 22 19c0-2.500-2.813-5-7.500-5ZM4 20h-.500c-.828 0-1.500-.768-1.500-1.715 0-1.612 1.273-3.224 3.500-3.924',
	more: 'M5.500 12h.010M12 12h.010M18.500 12h.010',
	panel:
		'M13 3h-2C7.229 3 5.343 3 4.172 4.172 3 5.343 3 7.229 3 11v2c0 3.771 0 5.657 1.172 6.828C5.343 21 7.229 21 11 21h2c3.771 0 5.657 0 6.828-1.172C21 18.657 21 16.771 21 13v-2c0-3.771 0-5.657-1.172-6.828C18.657 3 16.771 3 13 3ZM15 3v18',
	clip: 'm18.169 12 1.544-1.544a4.367 4.367 0 0 0-6.177-6.177l-9.265 9.265a4.367 4.367 0 0 0 6.177 6.177l3.474-3.475a2.730 2.730 0 0 0-3.860-3.860l-1.930 1.930',
	at: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM18 20a10 10 0 1 1 4-8v1a3 3 0 0 1-6 0V8',
	list: 'M11 6h10M11 12h10M11 18h10M3 7.393S4 8.045 4.500 9c0 0 1.500-3.750 3.500-5M3 18.393s1 .652 1.500 1.607c0 0 1.500-3.750 3.500-5',
	done: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0ZM8 12.500l2.500 2.500L16 9',
	file: 'M8 18h8M8 14h8M8 10h2M13 2.500V3c0 2.828 0 4.243.879 5.121C14.757 9 16.172 9 19 9h.500M20 10.657V14c0 3.771 0 5.657-1.172 6.828C17.657 22 15.771 22 12 22s-5.657 0-6.828-1.172C4 19.657 4 17.771 4 14V9.456c0-3.245 0-4.868.886-5.967a4 4 0 0 1 .603-.603C6.588 2 8.211 2 11.456 2c.706 0 1.058 0 1.381.114.323.114.756.479 1.255.978l4.736 4.736c.578.578.867.867 1.020 1.235.152.367.152.776.152 1.594Z',
};
const icon = (name: keyof typeof ICONS): string =>
	`<svg class="lv-ic lv-i-${name}" viewBox="0 0 24 24"><path d="${ICONS[name]}"/></svg>`;
const person = (who: Person): string =>
	`<i class="lv-av" data-who="${who}">${who[0].toUpperCase()}<u class="lv-dot"></u></i>`;
const employee = (coat: Coat, state: CrewState = 'idle'): string =>
	`<i class="lv-av lv-ai" data-coat="${coat}">${crew({ coat, head: true, state })}<u class="lv-dot" data-is="idle"></u></i>`;
const MARK = '<em class="lv-mark">AI employee</em>';
const chip = (...says: string[]): string =>
	`<span class="lv-chip">${says.map((say, i) => `<u data-tone="${i}"><i></i>${say}</u>`).join('')}</span>`;
/** The live cursor of the product, in the colour of the person. */
const live = (who: Person, name: string): string =>
	`<div class="cur lv-cur lv-${who}" data-who="${who}"><svg viewBox="0 0 16 19"><path d="M1 1V14L5 10L8 17L11 15L7 9H14Z"/></svg><b>${name}</b></div>`;

const said = (n: number, face: string, name: string, time: string, body: string): string =>
	`<div class="lv-m lv-m${n}">${face}<div class="lv-say"><div class="lv-by"><b>${name}</b>${face.includes('lv-ai') ? MARK : ''}<span>${time}</span></div>${body}</div></div>`;

/** The frame of the app: the bar at the top, and the four areas at the left. */
const frame = (): string => {
	const area = (name: keyof typeof ICONS, label: string, more = ''): string =>
		`<div class="${more ? 'lv-on' : ''}"><i>${icon(name)}${more}</i>${label}</div>`;
	return `<div class="lv-top"><span class="lv-logo">${crew({ head: true })}</span>${icon('back')}${icon('fwd')}<i class="lv-team">S</i><b>Sample Agency</b>${icon('down')}<span class="lv-find">${icon('find')}Search<small>⌘K</small></span></div>
	<div class="lv-nav">${area('bot', 'Agents', '<em class="lv-need">1</em>')}${area('book', 'Library')}${area('apps', 'Apps')}${area('more', 'More')}<span></span>${icon('moon')}${icon('help')}${area('gear', 'Settings')}<i class="lv-me">A</i></div>`;
};

const rail = (): string => {
	const quiet = (a: number, b: number): string =>
		`<div class="lv-rm"><i>${icon('people')}</i><div>${bar(a)}${bar(b)}</div></div>`;
	return `<div class="lv-rail"><div class="lv-bar"><b>Chats</b></div><div class="lv-list"><span class="lv-pill">${icon('plus')}New chat</span>
		<div class="lv-kinds"><span>Channels</span><span>DMs</span><span class="lv-on">Group chats</span></div>
		<div class="lv-rm lv-on"><i>${icon('people')}</i><div><b>client-report</b><small>Shared · 5 members</small></div><span class="lv-here"><u class="lv-dot"></u>3</span></div>
		<div class="lv-rm"><i>${icon('people')}</i><div><b>autumn-launch</b><small>Shared · 4 members</small></div><em>2</em></div>
		${quiet(58, 78)}${quiet(74, 62)}${quiet(46, 70)}</div></div>`;
};

const room =
	(): string => `<div class="lv-main"><div class="lv-bar">${icon('back')}<div class="lv-name"><b>client-report</b><small><span>Shared · </span>5 members · 3 online</small></div>
	<div class="lv-stack">${person('ben')}${person('mina')}${employee('research')}${employee('marketing')}<i class="lv-av">+1</i></div>
	<div class="lv-tools"><span>${icon('people')}5</span>${icon('link')}${icon('more')}${icon('panel')}</div></div>
	<div class="feed"><div class="lv-flow">
	<div class="lv-day">Mon, Nov 2</div>
	${said(0, person('ben'), 'Ben', '9:58', `<div class="lv-old">${bar(64)}</div>`)}
	<div class="lv-m lv-own"><div class="lv-say"><div class="lv-by"><span>You</span><span>10:01</span></div><div class="lv-old">${bar(100)}</div></div></div>
	${said(0, person('mina'), 'Mina', '10:06', `<div class="lv-old">${bar(82)}${bar(46)}</div>`)}
	${said(1, person('ben'), 'Ben', '10:38', '<span class="lv-text">My October notes.<br>Linen shirts: $4,180, up from $3,320.<br>Canvas bags: $640, up from $610.</span>')}
	${said(2, person('mina'), 'Mina', '10:41', '<span class="lv-text">The client wants the report by Friday.</span>')}
	${said(3, person('ben'), 'Ben', '10:42', '<span class="lv-text"><em class="lv-at">@Research</em> which product grew the most?</span>')}
	${said(4, employee('research', 'thinking'), 'Research', '10:42', '<div class="lv-thread">Replied in a thread</div><div class="lv-ans"><span class="lv-busy"><i></i><i></i><i></i>Working on it…</span><span class="lv-text"><b>Linen shirts</b>, up 26%. Canvas bags are up 5%.</span></div>')}
	<div class="lv-m lv-own lv-m5"><div class="lv-say"><div class="lv-by"><span>You</span><span>10:42</span></div><div class="lv-card"><div class="lv-label">${icon('list')}Task for Marketing${chip('Waiting for approval', 'Working', 'Done')}</div>
		<div class="lv-title">Write the October client report</div><div class="lv-ends"><small>Asked by Asha</small><span class="lv-go"><span class="lv-pill lv-review">Review request</span><span class="lv-pill lv-open">Open thread</span></span></div></div></div></div>
	${said(6, employee('marketing', 'thinking'), 'Marketing', '10:43', `<span class="lv-busy lv-job"><i></i><i></i><i></i>Working on it…</span><div class="lv-out"><span class="lv-text lv-news">The report is ready. One number needs a source.</span><div class="lv-card"><div class="lv-label">${icon('done')}Result<span class="lv-chip"><u data-tone="2"><i></i>Done</u></span></div><div class="lv-file">${icon('file')}october-report.docx</div></div><span class="lv-thumb">👍 <b>1</b></span></div>`)}
	${said(7, person('ben'), 'Ben', '10:51', '<span class="lv-text">I have that source. I will add it.</span>')}
	</div></div>
	<div class="lv-foot"><div class="lv-type"></div><div class="lv-box"><span>Message this group…</span><div>${icon('clip')}${icon('at')}<i>${icon('send')}</i></div></div><small>Mention an AI employee and it answers here. Everyone in this chat sees it.</small></div>
	<div class="lv-live">${live('ben', 'Ben')}${live('mina', 'Mina')}</div></div>`;

const details = (): string => {
	const member = (face: string, name: string, more: string, now: string): string =>
		`<div class="lv-mem">${face}<div><b>${name}</b> ${more}<small>${now}</small></div></div>`;
	const field = (label: string, value: string): string =>
		`<div class="lv-field"><b>${label}</b><span>${value}</span></div>`;
	return `<div class="lv-side"><div class="lv-bar"><b>Room details</b><span class="lv-shut">${icon('shut')}</span></div>
		<div class="lv-tabs" data-is="work"><span class="lv-t1">People</span><span>Context</span><span class="lv-t2">Work</span><span>Coordination</span><i class="lv-ink"></i></div>
		<div class="lv-body"><div class="lv-who"><div class="lv-h">Members</div>
			${member(person('asha'), 'Asha', '<span>· owner</span>', 'online')}${member(person('ben'), 'Ben', '<span>· member</span>', 'online')}${member(person('mina'), 'Mina', '<span>· member</span>', 'online')}
			${member(employee('research'), 'Research', MARK, 'idle')}${member(employee('marketing'), 'Marketing', MARK, '<span class="lv-now"><u>idle</u><u>waiting for approval</u></span>')}
			<div class="lv-add"><span>Choose a workspace member</span><b>Invite</b></div><div class="lv-add"><span>Select employee</span><b>Add</b></div></div>
		<div class="lv-work"><div class="lv-h">Work requests</div>
			<div class="lv-req"><b>Write the October client report</b><small>Asha handed to @Marketing</small>${chip('Waiting for approval', 'Working', 'Done')}</div>
			<div class="lv-slot"><div class="lv-ask"><div class="lv-big">Review this shared run</div><small>Only the person who asked can approve.</small>
				${field('Actor', 'Asha')}${field('Target', 'Artifact workspace')}${field('Action', 'Write the October client report')}
				<div class="lv-check"><i><svg viewBox="0 0 16 16"><path d="M3.500 8.500l3 3 6-7"/></svg></i><span>I reviewed this exact task, target, provider, runtime and selected context.</span></div>
				<div class="lv-btns"><span class="lv-yes">Approve run</span><span>Reject run</span></div></div>
			<div class="lv-log"><div class="lv-runs"><div>Approval: approved</div><div class="lv-run"><u>Run: running</u><u>Run: completed</u></div></div>
				<div class="lv-req">${bar(52)}${bar(76)}</div><div class="lv-req">${bar(64)}${bar(58)}</div></div></div></div></div></div>`;
};

/** Shows one of several texts in the same place. The next text comes in after the last one has gone. */
const swap = (list: ArrayLike<Element>, s: number, at: number[]): void => {
	for (let i = 0; i < list.length; i++)
		(list[i] as HTMLElement).style.opacity = (
			(i ? seg(s, at[i - 1] + 0.1, at[i - 1] + 0.28) : 1) *
			(1 - (i < at.length ? seg(s, at[i], at[i] + 0.12) : 0))
		).toFixed(3);
};
const mark = (el: HTMLElement, name: 'is' | 'state', value: string): void => {
	if (el.dataset[name] !== value) el.dataset[name] = value;
};

/** The group chat of the Shiba app: people and AI employees work at the same time. The names and the work are made up. */
export const liveFilm: Kind = {
	wide: [1120, 640],
	slim: [390, 660],
	length: 16,
	poster: 14,
	beats: [
		['Talk', 0, 2.65],
		['Ask', 2.8, 4.5],
		['One yes', 5, 7.7],
		['Answers', 8.8, 11.15],
		['Reply', 12, 14],
	],
	html: () => `<div class="lv-win">${frame()}<div class="lv-page">${rail()}${room()}${details()}</div></div>${cursor('you')}`,
	draw(t, q, f) {
		// After RESET every part shows its first state again, behind the short fade.
		const s = t < RESET ? t : 0,
			veil = 1 - seg(t, FADE, RESET - 0.03, INOUT) + seg(t, RESET + 0.03, 15.95, INOUT),
			all = q.all;
		q('.lv-flow').style.opacity =
			q('.lv-live').style.opacity =
			q('.lv-body').style.opacity =
				veil.toFixed(3);

		// The conversation.
		[MINA_SAYS, BEN_ASKS, WORKING, TASK].forEach((at, i) => {
			lift(q(`.lv-m${i + 2}`), seg(s, at, at + 0.4), 18);
		});
		lift(q('.lv-m6'), seg(s, WORKS, WORKS + 0.4), 18);
		swap([q('.lv-job'), q('.lv-out')], s, [RESULT]);
		lift(q('.lv-m7'), seg(s, BEN_REPLIES, BEN_REPLIES + 0.4), 18);
		swap(q('.lv-ans').children, s, [ANSWER]);
		all('.lv-busy i').forEach((el, i) => {
			el.style.opacity = (0.65 + 0.35 * Math.cos((s - (i % 3) * 0.2) * 3.927)).toFixed(3);
		});
		const up = seg(s, THUMB, THUMB + 0.3);
		q('.lv-thumb').style.opacity = up.toFixed(3);
		q('.lv-thumb').style.transform = `scale(${(0.7 + 0.3 * up).toFixed(3)})`;
		const say = TYPING.find(([, from, to]) => s < to + 0.15 && s >= from) ?? TYPING[0],
			line = q('.lv-type');
		if (line.textContent !== say[0]) line.textContent = say[0];
		line.style.opacity = (seg(s, say[1], say[1] + 0.2) - seg(s, say[2], say[2] + 0.15)).toFixed(3);

		// The task: one status, in the card and in the details.
		all('.lv-main .lv-m5 .lv-chip, .lv-side .lv-chip').forEach((el) => {
			swap(el.children, s, [YES + 0.05, RESULT]);
		});
		swap(q('.lv-go').children, s, [YES + 0.05]);
		press(q('.lv-review'), s, REVIEW);
		const job = s < TASK ? 'idle' : s < YES ? 'wait' : s < RESULT ? 'work' : 'idle';
		all('[data-coat="marketing"] .lv-dot').forEach((el) => {
			mark(el, 'is', job);
		});
		mark(
			q('.lv-stack [data-coat="marketing"] .crew'),
			'state',
			s < TASK ? 'idle' : s < YES ? 'asking' : s < RESULT ? 'thinking' : 'done',
		);
		mark(q('.lv-m4 .crew'), 'state', s < ANSWER ? 'thinking' : 'done');
		mark(q('.lv-m6 .crew'), 'state', s < RESULT ? 'thinking' : 'done');
		q('.lv-need').style.opacity = (seg(s, TASK, TASK + 0.2) - seg(s, YES, YES + 0.2)).toFixed(3);

		// The details: People first, then the request that waits for Asha.
		const turn = f.slim ? REVIEW - 0.4 : REVIEW + 0.05,
			work = seg(s, turn, turn + 0.35, INOUT);
		swap([q('.lv-who'), q('.lv-work')], s, [turn]);
		swap(q('.lv-now').children, s, [TASK]);
		mark(q('.lv-tabs'), 'is', s < turn ? 'people' : 'work');
		const from = q('.lv-t1'),
			to = q('.lv-t2'),
			wide = from.offsetWidth + (to.offsetWidth - from.offsetWidth) * work;
		q('.lv-ink').style.transform =
			`translateX(${(from.offsetLeft + (to.offsetLeft - from.offsetLeft) * work).toFixed(1)}px) scaleX(${(wide / 100).toFixed(4)})`;
		q('.lv-side').style.transform = f.slim
			? `translateX(${((1 - seg(s, REVIEW + 0.05, REVIEW + 0.45) + seg(s, SHUT, SHUT + 0.4, INOUT)) * 125).toFixed(2)}%)`
			: 'none';
		press(q('.lv-check i'), s, CHECK);
		q('.lv-check').style.setProperty('--d', seg(s, CHECK, CHECK + 0.15).toFixed(3));
		press(q('.lv-yes'), s, YES);
		q('.lv-btns').style.opacity = (0.5 + 0.5 * seg(s, CHECK + 0.05, CHECK + 0.2)).toFixed(3);
		swap([q('.lv-ask'), q('.lv-log')], s, [YES + 0.12]);
		swap(q('.lv-run').children, s, [RESULT]);

		// The list follows the newest message.
		const need = (n: number, less = 0): number => {
			const el = q(`.lv-m${n}`);
			return Math.max(0, el.offsetTop + el.offsetHeight - less + 12 - q('.feed').clientHeight);
		};
		const growth = q('.lv-out').offsetHeight - q('.lv-job').offsetHeight;
		let was = need(1),
			y = was;
		(
			[
				[2, MINA_SAYS],
				[3, BEN_ASKS],
				[4, WORKING],
				[5, TASK],
				[6, WORKS, growth],
				[6, RESULT],
				[7, BEN_REPLIES],
			] as [number, number, number?][]
		).forEach(([n, at, less]) => {
			const now = need(n, less);
			y += (now - was) * seg(s, at - 0.1, at + 0.45, INOUT);
			was = now;
		});
		q('.lv-flow').style.transform = `translateY(${(-y).toFixed(1)}px)`;
		f.scroll = y;

		// The hands. One moves at a time, and each goes to the thing that it is about.
		const reads: readonly [string, number, number] = f.slim
				? ['.lv-m4 .lv-by', 1.14, 0.05]
				: ['.lv-ans', 1.05, 0.3],
			writes = f.slim ? 0.3 : 0.5;
		f.move(q('.lv-ben'), s, [
			[0, '.lv-m1 .lv-text', 1.08, 0.72],
			[0.5, '.lv-m1 .lv-text', 1.08, 0.72],
			[1.4, '.lv-box', writes, 0.5],
			[3.2, '.lv-box', writes, 0.5],
			[4.1, ...reads],
			[10.4, ...reads],
			[11.2, '.lv-file', 0.56, 0.3],
			[12.35, '.lv-file', 0.56, 0.3],
			[13.1, '.lv-box', writes, 0.5],
		]);
		f.move(q('.lv-mina'), s, [
			[0, '.lv-box', 0.72, 0.4],
			[1.6, '.lv-box', 0.72, 0.4],
			[2.5, '.lv-m2 .lv-text', 1.1, 0.3],
			[7.75, '.lv-m2 .lv-text', 1.1, 0.3],
			[8.6, '.lv-m5 .lv-ends', 0.55, 0.1],
			[11.2, '.lv-m5 .lv-ends', 0.55, 0.1],
			[12, '.lv-thumb', 1.5, 0.3],
		]);
		const rest: [number, number] = f.slim ? [0.6, 0.915] : [0.9, 0.9];
		f.move(q('.you'), s, [
			[0, null, ...rest],
			[4.2, null, ...rest],
			[5.05, '.lv-review', 0.92, 0.68],
			[5.6, '.lv-review', 0.92, 0.68],
			[6.35, '.lv-check i', 0.55, 0.55],
			[6.65, '.lv-check i', 0.55, 0.55],
			[7.05, '.lv-yes', 0.93, 0.68],
			...(f.slim
				? ([
						[7.75, '.lv-yes', 0.93, 0.68],
						[8.25, '.lv-shut', 0.55, 0.55],
						[8.8, '.lv-shut', 0.55, 0.55],
						[9.7, null, ...rest],
					] as const)
				: ([
						[8.9, '.lv-yes', 0.93, 0.68],
						[9.7, null, ...rest],
					] as const)),
		]);
	},
};
