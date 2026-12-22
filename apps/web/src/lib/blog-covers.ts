/**
 * Blog covers, drawn in code: one crew member and one thing that fits the subject.
 * PostCover.astro puts both on the crew member's tint. A post keeps its cover, because
 * the choice depends only on its id and category. The drawings use a 180 by 150 box and
 * the classes in the "covers" part of blog.css, so they follow the light and dark theme.
 */
import type { BlogCategory } from './blog-listing';
import type { Coat, CrewState } from './crew';

export interface Cover {
	coat: Coat;
	state: CrewState;
	/** The drawing, as SVG shapes. */
	art: string;
	/** Puts the crew member on the left. */
	flip: boolean;
}

const box = (x: number, y: number, w: number, h: number, r = 12, c = 'paper') => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`;
const bar = (x: number, y: number, w: number, c = 'line') => box(x, y, w, 7, 3.5, c);
const text = (x: number, y: number, s: string, c = '') => `<text x="${x}" y="${y}"${c && ` class="${c}"`}>${s}</text>`;
const button = (x: number, y: number, w: number, s: string, c = 'accent', on = 'on mid') => box(x, y, w, 24, 12, c) + text(x + w / 2, y + 16.5, s, on);
const disc = (x: number, y: number, r: number, c = 'paper') => `<circle class="${c}" cx="${x}" cy="${y}" r="${r}"/>`;
const stroke = (d: string, c = 'edge') => `<path class="${c}" d="${d}"/>`;
const mark = (x: number, y: number, d: string, c: string, r: number) => disc(x, y, r, c) + `<path class="cut" transform="translate(${x} ${y}) scale(${r / 9})" d="${d}"/>`;
const tick = (x: number, y: number, r = 9) => mark(x, y, 'M-4 .5l3 3.300 5-6.600', 'ok', r);
const cross = (x: number, y: number, r = 9) => mark(x, y, 'M-3.500-3.500l7 7M3.500-3.500l-7 7', 'bad', r);
const page = (x: number, y: number, w: number, h: number) => box(x, y, w, h) + bar(x + 14, y + 16, w * 0.46, 'ink');
const each = <T>(list: readonly T[], draw: (item: T, i: number) => string) => list.map(draw).join('');

const ART = {
	diff: box(4, 10, 172, 130) + each([20, 32, 44], (x) => disc(x, 25, 4, 'line')) + stroke('M4 39H176') + bar(18, 52, 74)
		+ box(12, 67, 156, 17, 5, 'badsoft') + bar(20, 72, 92, 'bad') + box(12, 88, 156, 17, 5, 'oksoft') + bar(20, 93, 118, 'ok') + box(12, 109, 156, 17, 5, 'oksoft') + bar(20, 114, 66, 'ok'),
	costs: box(4, 8, 172, 134) + each([[22, 26], [58, 42], [94, 62]] as const, ([x, h]) => box(x, 126 - h, 26, h, 5, 'line')) + box(130, 38, 26, 88, 5, 'wait') + stroke('M16 54H164', 'edge blue dash') + text(18, 46, 'Limit', 'blue'),
	folders: each([[46, 2], [26, 31], [6, 60]] as const, ([x, y], i) => stroke(`M${x} ${y + 12}q0-10 10-10h30l9 10h69q10 0 10 10v50q0 10-10 10h-108q-10 0-10-10z`, 'paper') + text(x + 14, y + 25, `Client ${'CBA'[i]}`)) + tick(112, 122, 12),
	stairs: each([[6, 34], [47, 60], [88, 86], [129, 112]] as const, ([x, h], i) => box(x, 144 - h, 45, h, 8) + (i < 2 ? tick(x + 22.5, 144 - h + 18) : '')) + stroke('M151 32V4') + '<path class="accent" d="M152 4h22l-6 7 6 7h-22z"/>' + bar(142, 48, 19) + bar(101, 74, 19),
	sourced: page(18, 6, 112, 138) + bar(32, 40, 84) + box(28, 53, 92, 19, 6, 'soft') + bar(34, 59, 70, 'accent') + bar(32, 80, 78) + bar(32, 94, 84) + bar(32, 108, 52) + stroke('M120 62C146 62 148 74 148 88', 'edge blue') + button(112, 90, 66, 'Source'),
	checklist: box(26, 14, 128, 130) + box(66, 6, 48, 17, 8, 'ink') + each([46, 71, 96], (y, i) => tick(48, y) + bar(66, y - 3.5, [66, 48, 58][i])) + disc(48, 121, 8) + bar(66, 117.500, 40),
	brief: `<g transform="rotate(5 90 75)">${box(50, 8, 112, 134)}</g>` + page(24, 6, 116, 138) + each([42, 62, 82], (y, i) => bar(38, y, [66, 54, 62][i]) + disc(120, y + 3.5, 6, 'accent')) + stroke('M36 102H128') + disc(46, 122, 9, 'wait') + text(46, 126.500, '?', 'deep mid') + bar(62, 118.500, 58),
	board: box(4, 14, 172, 122) + each([14, 68, 122], (x, i) => box(x, 26, 44, 98, 8, 'panel') + bar(x + 8, 34, 22, 'ink') + box(x + 6, 48, 32, 22, 5, i === 1 ? 'accent' : 'paper') + (i < 2 ? box(x + 6, 75, 32, 22, 5) : tick(x + 22, 88))),
	key: box(52, 66, 122, 74) + text(68, 90, 'Plan') + bar(68, 102, 82) + bar(68, 117, 56) + '<path class="key" d="M60 30H146v12h-10v12h-14V42h-12v9H98v-9H60z"/>' + '<circle class="key" cx="38" cy="38" r="28"/>' + disc(32, 38, 9),
	gate: box(96, 72, 66, 68, 8) + stroke('M96 94h66M129 94v46') + box(12, 50, 22, 92, 8, 'ink') + box(12, 42, 166, 22, 11) + each([48, 84, 120], (x) => `<path class="accent" d="M${x} 43.500h18l-10 19h-18z"/>`) + disc(23, 26, 13, 'wait edged'),
	thread: box(4, 8, 172, 134) + disc(28, 33, 11, 'ink') + bar(48, 23, 40, 'ink') + bar(48, 37, 96) + box(46, 56, 116, 72, 10, 'panel') + bar(58, 68, 74) + bar(58, 81, 50) + button(56, 96, 72, 'Approve'),
	plug: stroke('M0 116C22 116 6 76 34 76', 'edge thick') + box(28, 48, 46, 56, 14, 'accent') + each([58, 84], (y) => box(74, y, 24, 9, 3, 'ink')) + box(122, 26, 54, 100, 14) + each([56, 82], (y) => box(134, y, 28, 13, 6, 'ink')),
	compare: each([4, 96], (x) => page(x, 12, 80, 126) + each([46, 62, 78, 110], (y, i) => bar(x + 14, y, [48, 38, 50, 34][i]))) + box(12, 89, 64, 17, 5, 'oksoft') + bar(18, 94, 46, 'ok') + box(104, 89, 64, 17, 5, 'badsoft') + bar(110, 94, 30, 'bad') + cross(164, 97.500, 11),
	drawers: box(24, 6, 132, 138) + each([16, 102], (y) => box(34, y, 112, 32, 7, 'panel') + box(74, y + 13, 32, 7, 3.500, 'ink')) + each([46, 68, 90], (x, i) => box(x, 46 + (i % 2) * 5, 44, 40, 5, i === 1 ? 'soft edged' : 'paper')) + box(14, 64, 152, 36, 9) + text(90, 87, 'Notes', 'mid'),
	lock: box(98, 24, 78, 108, 12, 'panel dash') + bar(112, 42, 40, 'ink') + bar(112, 62, 48) + bar(112, 76, 38) + bar(112, 90, 46) + stroke('M24 74V52a26 26 0 0 1 52 0V74', 'edge thick') + box(6, 70, 88, 70, 16, 'accent edged') + disc(50, 98, 9, 'cream') + box(46.500, 98, 7, 22, 3.500, 'cream'),
	choices: box(4, 12, 172, 126) + each([['Ask', 'soft', 'blue mid'], ['Auto', 'oksoft', 'good mid'], ['Off', 'panel', 'dim mid']] as const, ([s, c, t], i) => bar(20, 38 + i * 38, [70, 54, 62][i]) + button(110, 29.500 + i * 38, 52, s, c, t)) + stroke('M16 61H164M16 99H164', 'hair'),
	options: each([['Harness', 4], ['Model', 94]] as const, ([s, x], n) => box(x, 16, 82, 118) + text(x + 14, 40, s) + each([62, 86, 110], (y, i) => disc(x + 20, y, 7) + (i === n ? disc(x + 20, y, 3.800, 'accent') : '') + bar(x + 34, y - 3.500, [32, 24, 30][i]))),
	stopwatch: box(78, 2, 24, 14, 5, 'ink') + stroke('M90 14v12M138 32l9-9', 'edge thick') + disc(90, 84, 58) + '<path class="soft" d="M90 84V34A50 50 0 0 1 133.300 109z"/>' + stroke('M90 36v8M138 84h-8M90 132v-8M42 84h8') + stroke('M90 84L122 65', 'edge blue thick') + disc(90, 84, 6, 'ink'),
	switches: box(20, 8, 140, 134) + each([32, 61, 90, 119], (y, i) => bar(36, y - 3.500, [56, 42, 60, 48][i]) + box(112, y - 9.500, 34, 19, 9.500, i === 1 ? 'accent' : 'line') + disc(i === 1 ? 136.500 : 121.500, y, 6.500, 'cream')),
	receipt: stroke('M34 4H146V146l-14-9-14 9-14-9-14 9-14-9-14 9-14-9-14 9z', 'paper') + bar(50, 20, 48, 'ink') + each([42, 58, 74], (y, i) => bar(50, y, [40, 52, 34][i]) + bar(114, y, 16)) + stroke('M50 92H130', 'edge dash') + bar(50, 109, 34, 'ink') + tick(120, 112, 12),
	undo: stroke('M22 104H158', 'edge thick') + each([22, 67, 112], (x) => disc(x, 104, 12)) + tick(67, 104, 12) + cross(158, 104, 15) + stroke('M152 78C140 26 82 26 70 74', 'edge blue thick') + stroke('M54 62l15 16 14-17', 'edge blue thick') + bar(8, 130, 28) + bar(98, 130, 28),
	calendar: box(14, 16, 152, 126) + box(14, 16, 152, 30, 12, 'accent edged') + each([50, 130], (x) => box(x - 4, 6, 8, 22, 4, 'ink')) + each([0, 1, 2, 3, 4], (i) => each([58, 84, 110], (y, row) => box(27 + i * 26, y, 20, 20, 5, i === row + 1 ? 'soft' : 'panel') + (i === row + 1 ? `<circle class="accent" cx="${37 + i * 26}" cy="${y + 10}" r="5"/>` : ''))),
	loop: `<circle class="edge thick" cx="90" cy="80" r="52"/>` + stroke('M131 64l11 12 11-12M27 78l11-12 11 12', 'edge thick') + box(56, 8, 68, 38, 19, 'accent edged') + text(90, 32, 'You', 'on mid') + disc(136, 112, 15) + disc(44, 112, 15) + disc(136, 112, 5, 'line') + disc(44, 112, 5, 'line'),
	log: box(4, 12, 172, 126, 12, 'night') + each([20, 32, 44], (x) => disc(x, 27, 4, 'dim')) + each([48, 65, 82], (y, i) => disc(24, y + 3.500, 3.500, 'good') + bar(36, y, [92, 64, 106][i], 'dim')) + cross(27, 111, 10) + text(46, 115.500, 'Stopped', 'pale'),
	parts: box(4, 6, 172, 138, 18) + text(20, 30, 'Harness') + each([[18, 44, 40, 38], [18, 90, 40, 40], [122, 44, 40, 38], [122, 90, 40, 40]] as const, ([x, y, w, h]) => box(x, y, w, h, 9, 'panel') + bar(x + 9, y + h / 2 - 3.500, 22)) + box(64, 44, 52, 86, 12, 'accent') + text(90, 91, 'Model', 'on mid'),
	handover: stroke('M14 8h78q12 0 12 12v28q0 12-12 12H42l-16 15V60H14Q2 60 2 48V20Q2 8 14 8z', 'paper') + bar(18, 24, 66) + bar(18, 38, 44) + stroke('M44 92v14q0 12 12 12h12M58 108l12 10-12 10', 'edge blue thick') + page(88, 48, 86, 96) + bar(102, 82, 56) + bar(102, 96, 44) + tick(156, 124, 12),
	folder: `<g transform="rotate(-6 90 60)">${box(44, 4, 96, 96, 8)}${text(60, 30, 'LICENSE', 'code')}${bar(60, 42, 62)}${bar(60, 56, 50)}</g>` + stroke('M14 62q0-10 10-10h38l12 12h82q10 0 10 10l-8 58q-2 10-12 10H34q-10 0-12-10z', 'accent edged'),
	screen: stroke('M90 112v24M58 140h64', 'edge thick') + box(6, 8, 168, 106, 14) + box(20, 20, 140, 18, 9, 'panel') + bar(32, 25.500, 60) + bar(24, 52, 58, 'ink') + bar(24, 68, 74) + bar(24, 82, 50) + '<path class="accent edged" d="M112 54l46 20-20 7-8 20z"/>',
	tangle: stroke('M30 32C80 10 60 130 146 118M34 116C40 40 130 100 146 30M30 32C120 60 20 90 90 76') + each([[30, 32], [146, 30], [34, 116], [90, 74]] as const, ([x, y]) => disc(x, y, 17) + disc(x, y, 5, 'line')) + cross(146, 118, 18),
	house: stroke('M12 72L90 8l78 64', 'edge thick') + '<path class="paper" d="M28 60L90 10l62 50v72q0 10-10 10H38q-10 0-10-10z"/>' + each([58, 84, 110], (y) => box(50, y, 80, 20, 6, 'panel edged') + disc(63, y + 10, 4, 'ok') + bar(78, y + 6.500, 38)),
	form: page(12, 6, 126, 138) + each([40, 70, 100], (y, i) => bar(26, y, [38, 52, 30][i]) + box(26, y + 11, 98, 13, 4, 'panel')) + '<path class="key" d="M150 40l18 12-40 62-22 12 4-24z"/>' + stroke('M142 53l18 12'),
	letter: `<g transform="rotate(-3 90 60)">${page(34, 4, 112, 110)}${bar(48, 38, 84)}${bar(48, 52, 72)}</g>` + stroke('M10 72l80 44 80-44v62q0 10-10 10H20q-10 0-10-10z', 'soft edged') + stroke('M12 142l56-38M168 142l-56-38') + disc(90, 116, 12, 'accent'),
	note: page(30, 6, 120, 138) + each([42, 58, 74, 90], (y, i) => bar(44, y, [88, 74, 92, 48][i])) + button(44, 108, 62, 'Read'),
} as const;

type Pick = readonly [coat: Coat, state: CrewState, art: keyof typeof ART, flip?: 1];

// Coats are set so that two covers next to each other in a list never wear the same one.
const PICKS: Record<string, Pick> = {
	'agentic-coding-explained': ['research', 'asking', 'diff', 1],
	'ai-agent-costs': ['operations', 'thinking', 'costs', 1],
	'ai-employees-for-agencies': ['marketing', 'done', 'folders'],
	'ai-employees-for-engineering-teams': ['engineering', 'done', 'stairs', 1],
	'ai-employees-for-marketing-teams': ['marketing', 'thinking', 'sourced', 1],
	'ai-employees-for-operations': ['operations', 'done', 'checklist'],
	'ai-employees-for-research': ['research', 'thinking', 'brief', 1],
	'ai-employees-for-small-teams': ['main', 'love', 'board', 1],
	'api-keys-vs-subscriptions': ['support', 'thinking', 'key'],
	'approval-gate': ['main', 'asking', 'gate', 1],
	'approvals-in-slack-not-another-dashboard': ['support', 'asking', 'thread', 1],
	'build-an-mcp-server-for-ai-employees': ['main', 'idle', 'plug'],
	'checking-ai-agent-output': ['research', 'done', 'compare', 1],
	'context-and-memory-for-ai-employees': ['support', 'thinking', 'drawers', 1],
	'credentials-that-never-enter-the-container': ['operations', 'asking', 'lock', 1],
	'governing-tool-calls': ['support', 'idle', 'choices'],
	'harness-and-model-choices': ['research', 'idle', 'options'],
	'human-in-the-loop-patterns': ['main', 'done', 'stopwatch'],
	'least-privilege-for-ai-agents': ['operations', 'asking', 'switches'],
	'receipts-for-ai-work': ['sales', 'done', 'receipt', 1],
	'rolling-back-ai-changes': ['operations', 'thinking', 'undo'],
	'scheduling-recurring-work': ['marketing', 'idle', 'calendar'],
	'the-agent-loop-and-the-human-checkpoint': ['research', 'asking', 'loop', 1],
	'what-a-failed-run-looks-like': ['sales', 'thinking', 'log'],
	'what-is-an-agent-harness': ['engineering', 'thinking', 'parts'],
	'what-is-an-ai-employee': ['marketing', 'idle', 'handover', 1],
	'what-open-source-should-mean-for-ai-agents': ['support', 'love', 'folder'],
	'when-an-agent-needs-a-computer': ['engineering', 'idle', 'screen'],
	'why-i-built-shiba': ['main', 'love', 'letter', 1],
	'why-multi-agent-systems-fail': ['sales', 'thinking', 'tangle'],
	'why-self-host-a-coding-agent': ['engineering', 'idle', 'house', 1],
	'write-a-brief-for-an-ai-employee': ['sales', 'asking', 'form', 1],
};

/** A post with no cover of its own yet gets one from its category. The id decides which. */
const BY_CATEGORY: Record<BlogCategory, readonly Pick[]> = {
	guide: [['support', 'idle', 'note'], ['marketing', 'asking', 'checklist'], ['research', 'thinking', 'sourced'], ['operations', 'done', 'form']],
	journal: [['engineering', 'thinking', 'log'], ['sales', 'done', 'receipt'], ['engineering', 'asking', 'diff']],
	note: [['main', 'idle', 'letter'], ['research', 'love', 'note'], ['support', 'thinking', 'handover']],
};

export function postCover(id: string, category: BlogCategory): Cover {
	let hash = 0;
	for (const letter of id) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
	const pool = BY_CATEGORY[category];
	const [coat, state, art, flip] = PICKS[id] ?? pool[hash % pool.length]!;
	return { coat, state, art: ART[art], flip: flip === 1 };
}
