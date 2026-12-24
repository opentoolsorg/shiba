import { crew } from '../crew.ts';
import { cursor, INOUT, lift, press, seg, type Film, type Kind, type Parts } from '../film-kit.ts';

// One weight and one box for every icon.
const PATHS = {
	home: 'M3.5 9L10 3.500 16.500 9v7.500h-4.250V12h-4.500v4.500H3.500z',
	dms: 'M3 9.500a5.500 5 0 0111 0 5.500 5 0 01-7.700 4.600L3.500 15l.800-2.600A4.800 4.800 0 013 9.500zM15.800 8.300a4.600 4.600 0 01.400 6.200l.500 2-2.300-.600a6 6 0 01-4.400.500',
	bell: 'M10 3a4.600 4.600 0 00-4.600 4.600c0 3.400-1.700 4.400-1.700 6h12.600c0-1.600-1.700-2.600-1.700-6A4.600 4.600 0 0010 3zM8.300 16.300a1.800 1.800 0 003.400 0',
	later: 'M5.500 3.500h9v13L10 13l-4.500 3.500z',
	more: 'M5 10h.01M10 10h.01M15 10h.01',
	kebab: 'M10 5h.01M10 10h.01M10 15h.01',
	plus: 'M10 4.500v11M4.500 10h11',
	down: 'M6 8l4 4 4-4',
	back: 'M12.500 4.500L7 10l5.500 5.500',
	next: 'M7.500 4.500L13 10l-5.500 5.500',
	clock: 'M10 3a7 7 0 100 14 7 7 0 000-14zM10 6v4l2.700 1.700',
	search: 'M9 3.500a5.500 5.500 0 100 11 5.500 5.500 0 000-11zM13 13l3.800 3.800',
	help: 'M10 3a7 7 0 100 14 7 7 0 000-14zM8 8.200c0-2.700 4.100-2.500 4.100 0 0 1.500-2.100 1.500-2.100 3.100M10 13.800h.01',
	filter: 'M4 6h12M6.500 10h7M8.500 14h3',
	compose:
		'M10.500 4H5.500A1.500 1.500 0 004 5.500v9A1.500 1.500 0 005.500 16h9a1.500 1.500 0 001.500-1.500v-5M9 11l.300-2.300L15 3l2 2-5.700 5.700z',
	threads: 'M4 4h12v9H9l-3.500 3v-3H4zM7 7.300h6M7 9.900h3.500',
	phones:
		'M4 12.500V10a6 6 0 0112 0v2.500M4 11.500h2.500v4.500H5.300A1.300 1.300 0 014 14.700zM16 11.500h-2.500v4.500h1.200a1.300 1.300 0 001.300-1.300z',
	files: 'M6.500 3h5l3.500 3.500V17h-8.500zM11.500 3v3.500H15',
	close: 'M5 5l10 10M15 5L5 15',
	pop: 'M8 4.500H4.500v11h11V12M11.500 4h4.500v4.500M16 4l-6 6',
	bold: 'M6.500 4.500h4.200a2.700 2.700 0 010 5.400H6.500zM6.500 9.900h4.900a2.800 2.800 0 010 5.600H6.500z',
	italic: 'M9 4.500h5M6 15.500h5M11.700 4.500l-3.400 11',
	strike:
		'M4 10h12M13.300 6.500C12.600 4.900 11.300 4.400 10 4.400c-2 0-3.400 1-3.400 2.700M6.500 13.300c.600 1.600 1.900 2.300 3.500 2.300 2 0 3.500-1 3.500-2.800',
	link: 'M8.500 11.500l3-3M9 6.500l1.600-1.600a3.200 3.200 0 014.500 4.500L13.500 11M11 13.500l-1.600 1.600a3.200 3.200 0 01-4.500-4.500L6.500 9',
	list: 'M8 5.500h8M8 10h8M8 14.500h8M4.300 5.500h.01M4.300 10h.01M4.300 14.500h.01',
	code: 'M7 6l-4 4 4 4M13 6l4 4-4 4',
	smile:
		'M10 3a7 7 0 100 14 7 7 0 000-14zM7.300 11.500a3 3 0 005.400 0M7.800 8.200h.01M12.200 8.200h.01',
	at: 'M13 10a3 3 0 11-6 0 3 3 0 016 0zm0-3v4.200c0 2 3.700 1.900 3.700-1.200A6.700 6.700 0 1013.500 15.700',
	video: 'M3.500 6h9v8h-9zM12.500 9l4-2.500v7l-4-2.500',
	mic: 'M10 3a2.300 2.300 0 00-2.300 2.300v4a2.300 2.300 0 004.600 0v-4A2.300 2.300 0 0010 3zM5 9.500a5 5 0 0010 0M10 14.500V17',
	slash: 'M4 4h12v12H4zM11.700 7l-3.400 6',
	page: 'M7 6.500h6M7 10h6M7 13.500h3.500',
	grid: 'M4.500 5h11v10h-11zM4.500 8.300h11M4.500 11.700h11M8.500 5v10',
} as const;
const ico = (name: keyof typeof PATHS, size = 18): string =>
	`<svg class="sk-ic sk-i-${name}" viewBox="0 0 20 20" width="${size}" height="${size}"><path d="${PATHS[name]}"/></svg>`;

type Who = 'asha' | 'ben' | 'mina' | 'report' | 'shiba';
const NAMES: Record<Who, string> = {
	asha: 'Asha',
	ben: 'Ben',
	mina: 'Mina',
	report: 'Sales report',
	shiba: 'shiba',
};
// The run posts under the name and the picture of the employee. The files come from the app itself.
const face = (who: Who): string =>
	`<i class="sk-face sk-${who}">${who === 'shiba' ? crew({ head: true }) : who === 'report' ? '📊' : NAMES[who][0]}</i>`;
const msg = (cls: string, who: Who, time: string, body: string, joined = false): string =>
	`<div class="sk-msg ${cls}${joined ? ' sk-joined' : ''}">${joined ? '<i></i>' : face(who)}<div class="sk-body">${joined ? '' : `<div class="sk-meta"><b>${NAMES[who]}</b>${who === 'report' || who === 'shiba' ? '<span class="sk-badge">APP</span>' : ''}<span class="sk-time">${time}</span></div>`}${body}</div></div>`;
const react = (cls: string, emoji: string, count = 1): string =>
	`<div class="sk-react ${cls}"><span>${emoji}<b>${count}</b></span></div>`;
const at = (name: string, cls = ''): string => `<span class="sk-at ${cls}">@${name}</span>`;

const WORDS =
	' employee:sales-report 1 to 31 October, in USD. Web 41,800. Stores 27,300. Phone 12,900.';
const REQUEST = '1 to 31 October, in USD. Web 41,800. Stores 27,300. Phone 12,900.';
const field = (label: string, value: string): string => `<div><b>${label}:</b> ${value}</div>`;
const link = (text: string): string => `<span class="sk-link">${text}</span>`;

// The same blocks in the same order as `buildApprovalBlocks` in apps/backend/src/slack-approval.ts.
const CARD = `<div class="sk-text"><div><b>Approval requested</b></div>${field('Actor', 'U024BE7LH')}${field('Target', 'Ephemeral workspace')}${field('Action', 'Use only the figures in the request.')}<div class="sk-rule">---</div><div>${REQUEST}</div>${field('Frozen input hash', '9f2c41d07be3')}${field('Expires', '2026-11-03T09:41:16.204Z')}${field('Bot', 'Sales report')}${field('Agent', 'opencode')}<div>${link('Open Shiba')}</div></div>
<div class="sk-ctx">thread <code>slack:T024BE7LD:C024BE91L:1793612474.000100</code> · approval <code>5b1f0c9e-7a42-4d1b-9c35-2e8d6f03a7b4</code></div>
<div class="sk-act"><div class="sk-btns"><span class="sk-btn sk-yes">Approve</span><span class="sk-btn sk-no">Reject</span></div><div class="sk-ctx sk-done"><b>Approved</b> by ${at('Asha', 'sk-me')}. run starting</div></div>`;

const STEPS = ['Prepare workspace', 'Configure agent', 'Execute task', 'Collect deliverables'];
const PROGRESS = `<div class="sk-text"><div><b class="sk-ptitle"></b></div>${STEPS.map(() => '<div class="sk-step"><i></i><span></span></div>').join('')}</div><div class="sk-ctx sk-pnote"></div>`;
const DONE = `<div class="sk-text"><div>done. here's what changed in sales-report-workspace:</div><div>opencode completed for workspace sales-report-workspace: 2 changed files.</div><div>October total: 82,000 USD. Web made 51% of it. The request had no September figures, so there is no trend.</div><div>2 files changed.</div></div>`;
const output = (name: string, card: string): string =>
	`<div class="sk-text"><div>Output: ${name}</div><div>Open in Shiba: ${link('https://app.tryshiba.dev/work/')}</div></div>${card}`;
const fileHead = (icon: 'page' | 'grid', cls: string, name: string, type: string): string =>
	`<div class="sk-fhead"><i class="${cls}">${ico(icon, 22)}</i><div><b>${name}</b><span>${type}</span></div></div>`;
const PDF = `<div class="sk-file">${fileHead('page', 'sk-pdf', 'report.pdf', 'PDF')}<div class="sk-sheet"><div class="sk-paper"><b>October sales</b><span>1 to 31 October 2026, in USD</span>${[
	['Web', '41,800', 100],
	['Stores', '27,300', 65],
	['Phone', '12,900', 31],
]
	.map(
		([n, v, w]) =>
			`<div><span>${n}</span><i style="width:${Number(w) * 0.9}%"></i><b>${v}</b></div>`,
	)
	.join('')}<div class="sk-sum"><span>Total</span><b>82,000</b></div></div></div></div>`;
const XLSX = `<div class="sk-file">${fileHead('grid', 'sk-xls', 'sales.xlsx', 'Excel Spreadsheet')}</div>`;

const SEND =
	'<i class="sk-send"><svg viewBox="0 0 20 20" width="16" height="16"><path d="M3 3.200l14.500 6.800L3 16.800l1.700-5.500L11 10 4.700 8.700z"/></svg></i>';
const composer = (
	cls: string,
	hint: string,
): string => `<div class="sk-comp ${cls}"><div class="sk-fmt">${ico('bold', 16)}${ico('italic', 16)}${ico('strike', 16)}<u></u>${ico('link', 16)}${ico('list', 16)}<u></u>${ico('code', 16)}</div>
<div class="sk-field"><span class="sk-hint">${hint}</span><span class="sk-typed"><span class="sk-tag"></span><span class="sk-rest"></span>${cls === 'sk-c1' ? '<i class="sk-caret"></i>' : ''}</span></div>
<div class="sk-tools"><i>${ico('plus', 16)}</i><b>Aa</b>${ico('smile')}${ico('at')}<u></u>${ico('video')}${ico('mic')}<u></u>${ico('slash')}</div><i class="sk-pmic">${ico('mic', 20)}</i>${cls === 'sk-c1' ? '' : SEND}</div>`;
const side = (cls: string, icon: string, name: string, count = ''): string =>
	`<div class="sk-item ${cls}">${icon}<span>${name}</span>${count && `<em>${count}</em>`}</div>`;
const chan = (name: string, cls = '', count = ''): string =>
	side(cls, '<i class="sk-hash">#</i>', name, count);
const person = (who: Who, cls = ''): string => side(`sk-dm ${cls}`, face(who), NAMES[who]);
const rail = (icon: keyof typeof PATHS, name: string, cls = ''): string =>
	`<div class="sk-tab ${cls}"><i>${ico(icon, 20)}</i>${name}</div>`;

/** Slack: one request, one approval card, one result. The names and the work are made up. */
export const slackFilm: Kind = {
	wide: [1120, 640],
	slim: [390, 660],
	length: 16,
	poster: 14,
	beats: [
		['Ask', 0, 3.2],
		['Approve', 3.9, 5.9],
		['Work', 6.9, 9.6],
		['Result', 10.8, 14],
	],
	html: () => `<div class="sk">
<div class="sk-bar"><span class="sk-lights"><i></i><i></i><i></i></span><span class="sk-nav">${ico('back')}${ico('next')}${ico('clock')}</span><span class="sk-search">${ico('search', 15)}Search Shop team</span>${ico('help')}</div>
<div class="sk-rail"><b class="sk-ws">S</b>${rail('home', 'Home', 'sk-on')}${rail('dms', 'DMs')}${rail('bell', 'Activity')}${rail('later', 'Later')}${rail('more', 'More', 'sk-dots')}<span class="sk-new">${ico('plus')}</span><span class="sk-mine">${face('asha')}</span></div>
<div class="sk-panel">
	<div class="sk-side"><div class="sk-team"><b>Shop team</b>${ico('down', 16)}<span></span>${ico('filter')}${ico('compose')}</div>
		${side('', ico('threads', 16), 'Threads')}${side('', ico('phones', 16), 'Huddles')}
		<div class="sk-sec">${ico('down', 14)}Channels</div>${chan('announcements')}${chan('price-list')}${chan('sales', 'sk-on')}${chan('stores', 'sk-unread', '2')}${chan('website')}
		<div class="sk-sec">${ico('down', 14)}Direct messages</div>${person('ben', 'sk-here')}${person('mina', 'sk-here')}${side('sk-dm sk-here', face('asha'), 'Asha <small>you</small>')}
		<div class="sk-sec">${ico('down', 14)}Apps</div>${side('sk-dm sk-here', face('shiba'), 'shiba')}
	</div>
	<div class="sk-main">
		<div class="sk-head"><span class="sk-pback">${ico('back', 22)}</span><div class="sk-title"><b># sales</b>${ico('down', 16)}<small>4 members</small></div><span class="sk-pact">${ico('phones', 22)}</span></div>
		<div class="sk-tabs"><span class="sk-on">${ico('threads', 16)}Messages</span><span>${ico('files', 16)}Files</span>${ico('plus', 16)}</div>
		<div class="sk-feed"><div class="sk-list">
			${msg('sk-old', 'mina', '11:02 AM', '<div class="sk-text">The new bags are in the storeroom.</div>')}
			${msg('sk-old', 'ben', '2:05 PM', '<div class="sk-text">The card reader works again.</div>')}
			<div class="sk-day"><span>Friday, October 30th${ico('down', 12)}</span></div>
			${msg('', 'mina', '3:20 PM', '<div class="sk-text">The stock count starts at four today.</div>')}
			${msg('', 'ben', '3:55 PM', '<div class="sk-text">Two stores are left to count.</div>')}
			${msg('', 'asha', '4:12 PM', '<div class="sk-text">The stock count is done. Thank you all.</div><div class="sk-react"><span>🙌<b>3</b></span></div>')}
			<div class="sk-day"><span>Today${ico('down', 12)}</span></div>
			${msg('', 'mina', '9:12 AM', '<div class="sk-text">The new price list is live in all stores.</div>')}
			${msg('', 'ben', '9:38 AM', '<div class="sk-text">October is closed. The figures are final.</div>')}
			${msg('sk-ask', 'asha', '9:41 AM', `<div class="sk-text sk-narrow">${at('shiba')}${WORDS}</div><div class="sk-text sk-wide">${at('shiba')}${WORDS}</div>${react('sk-eyes', '👀')}<div class="sk-replies"><span class="sk-open">${face('shiba')}<b class="sk-count"></b><span class="sk-last"></span></span></div>`)}
		</div></div>
		${composer('sk-c1', 'Message #sales')}
		<div class="sk-cap">${SEND}</div>
		<div class="sk-ctl"><span class="sk-members">${face('asha')}${face('ben')}${face('mina')}4</span><span class="sk-box">${ico('phones')}${ico('down', 12)}</span>${ico('search')}${ico('kebab')}</div>
		<div class="sk-thread"><div class="sk-head"><span class="sk-pback">${ico('back', 22)}</span><div class="sk-title"><b>Thread</b><small># sales</small></div><span class="sk-tact">${ico('pop')}${ico('kebab')}${ico('close')}</span></div>
			<div class="feed"><div class="flow">
				${msg('sk-root', 'asha', '9:41 AM', `<div class="sk-text">${at('shiba')}${WORDS}</div>`)}
				<div class="sk-divide"><span class="sk-count2"></span></div>
				${msg('k1', 'report', '9:41 AM', CARD)}
				${msg('k2', 'report', '', `<div class="sk-text">on it. opencode is starting on this workspace. i'll post updates here.</div>`, true)}
				${msg('k3', 'report', '', PROGRESS, true)}
				${msg('k4', 'report', '9:53 AM', DONE)}
				${msg('k5', 'shiba', '9:53 AM', `${output('report.pdf', PDF)}${react('sk-party', '🎉')}`)}
				${msg('k6', 'shiba', '', output('sales.xlsx', XLSX), true)}
			</div></div>
			${composer('sk-c2', 'Reply…')}
		</div>
	</div>
</div></div>${cursor('you')}`,
	draw,
};

const say = (el: HTMLElement, text: string): void => {
	if (el.textContent !== text) el.textContent = text;
};
const show = (el: HTMLElement, p: number): void => {
	el.style.opacity = p.toFixed(3);
};
const slide = (el: HTMLElement, x: number, y = 0): void => {
	el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
};
const line = (p: number): number => p;

// When each reply reaches the thread.
const REPLIES = [3.4, 7, 7.5, 10.9, 12, 12.4];

function draw(t: number, q: Parts, f: Film): void {
	const out = seg(t, 15.3, 15.85, INOUT),
		sent = f.slim ? 1.3 : 2.6;
	const open = seg(t, 4.15, 4.65, INOUT),
		pane = open * (1 - out);

	// Asha types on the desktop. The phone starts when the message is sent.
	const text =
		f.slim || t >= sent
			? ''
			: `@shiba${WORDS}`.slice(0, Math.round((WORDS.length + 6) * seg(t, 0.7, 2.3, line)));
	say(q('.sk-c1 .sk-tag'), text.slice(0, 6));
	say(q('.sk-c1 .sk-rest'), text.slice(6));
	show(q('.sk-c1 .sk-tag'), text ? 1 : 0);
	q('.sk-c1 .sk-tag').classList.toggle('sk-at', text.length > 6);
	show(q('.sk-c1 .sk-hint'), text ? 0 : 1);
	show(q('.sk-c1 .sk-caret'), !f.slim && t < 4 && (text || t % 1 < 0.5) ? 1 : 0);
	q('.sk-cap .sk-send').classList.toggle('sk-ready', text.length > 6);

	// The channel keeps its last message at the foot, so each new part pushes the list up.
	const ask = seg(t, sent, sent + 0.35) * (1 - out),
		rep = seg(t, 3.4, 3.75),
		eyes = seg(t, 8.8, 9.1);
	const narrow = q('.sk-ask .sk-narrow'),
		wide = q('.sk-ask .sk-wide');
	const spare = f.slim ? 0 : Math.max(0, narrow.offsetHeight - wide.offsetHeight) * (1 - pane);
	const eyesH = q('.sk-eyes').offsetHeight,
		repH = q('.sk-replies').offsetHeight;
	const hidden = spare + eyesH * (1 - eyes) + repH * (1 - rep);
	const swap = f.slim ? 1 : seg(pane, 0.3, 0.7, line);
	show(narrow, swap);
	show(wide, 1 - swap);
	show(q('.sk-ask'), ask);
	slide(q('.sk-list'), 0, hidden + (q('.sk-ask').offsetHeight - hidden) * (1 - ask));
	show(q('.sk-eyes'), eyes);
	slide(q('.sk-eyes'), 0, -spare + (1 - eyes) * 8);
	show(q('.sk-replies'), rep);
	slide(q('.sk-replies'), 0, -spare - eyesH * (1 - eyes) + (1 - rep) * 8);
	const count = Math.max(1, REPLIES.filter((r) => t >= r).length),
		replies = `${count} ${count === 1 ? 'reply' : 'replies'}`;
	say(q('.sk-count'), replies);
	say(q('.sk-count2'), replies);
	say(q('.sk-last'), `Last reply today at ${count > 3 ? '9:53' : count > 1 ? '9:42' : '9:41'} AM`);
	press(q('.sk-open'), t, 4.1);

	// The thread opens beside the channel on a desktop, and over it on a phone.
	const far = q('.sk-thread').offsetWidth;
	slide(q('.sk-thread'), far * (1 - pane));
	q.all('.sk-day span').forEach((el) => {
		slide(el, f.slim ? 0 : (-far / 2) * pane);
	});
	slide(q('.sk-ctl'), -far * pane);
	slide(q('.sk-cap'), -far * pane);

	// The card, then its receipt in the same place.
	press(q('.sk-yes'), t, 6.35);
	show(q('.sk-btns'), 1 - seg(t, 6.42, 6.58));
	lift(q('.sk-done'), seg(t, 6.54, 6.8), 6);

	// One status card changes in place while the work runs.
	const phase = t < 8 ? 0 : t < 8.5 ? 1 : t < 10.1 ? 2 : t < 10.6 ? 3 : 4;
	say(q('.sk-ptitle'), phase === 4 ? 'Run completed' : 'Run progress');
	q.all('.sk-step').forEach((el, i) => {
		say(el.children[0] as HTMLElement, i < phase ? '☑' : '☐');
		say(el.children[1] as HTMLElement, `${STEPS[i]}${i === phase ? ' (running)' : ''}`);
	});
	say(
		q('.sk-pnote'),
		[
			'cloning the repo',
			'setting up the workspace',
			'still on it. Running opencode headlessly.',
			'wrapping up. Collecting changed files and diff.',
			'Task completed. Deliverables collected.',
		][phase],
	);
	const parts = ['.k2', '.k3', '.k4', '.k5', '.k6'];
	parts.forEach((part, i) => {
		lift(q(part), seg(t, REPLIES[i + 1], REPLIES[i + 1] + 0.35), 14);
	});
	lift(q('.sk-party'), seg(t, 13.3, 13.6), 8);

	// The thread follows its last message.
	const box = q('.feed').clientHeight;
	const need = (part: string): number => {
		const el = q(part);
		return Math.max(0, el.offsetTop + el.offsetHeight + 12 - box);
	};
	let y = need('.k1'),
		before = y;
	parts.forEach((part, i) => {
		const next = need(part);
		y += (next - before) * seg(t, REPLIES[i + 1] - 0.1, REPLIES[i + 1] + 0.45, INOUT);
		before = next;
	});
	q('.flow').style.transform = `translateY(${(-y).toFixed(1)}px)`;
	f.scroll = y;

	const rest: [number, number] = f.slim ? [0.86, 0.5] : [0.52, 0.32],
		reply: [number, number] = f.slim ? [0.3, 0.55] : [0.97, 0.7];
	f.move(q('.you'), t, [
		[0, null, ...rest],
		[2.8, null, ...rest],
		[3.95, '.sk-open', ...reply],
		[4.7, '.sk-open', ...reply],
		[f.slim ? 5.6 : 6.1, '.sk-yes', 0.7, 0.72],
		[6.6, '.sk-yes', 0.7, 0.72],
		[7.8, null, ...rest],
	]);
	const tap = Math.max(seg(t, 3.75, 3.95) - seg(t, 4.2, 4.5), seg(t, 5.6, 5.8) - seg(t, 6.45, 6.7));
	show(q('.you'), f.slim ? tap : 1);
}
