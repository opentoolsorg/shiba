/**
 * Real evidence for the home page: one dated run and what users said.
 * Leave it empty until the run and the quotes exist. The section shows only when there is real content.
 */

export interface ProofRun {
	/** The day of the run, as YYYY-MM-DD. */
	date: string;
	title: string;
	summary: string;
	/** A site-relative path or an https address. */
	video: { src: string; poster: string };
	/** The receipt of this run. A site-relative path or an https address. */
	receipt: string;
}

export interface ProofQuote {
	quote: string;
	name: string;
	role: string;
	company: string;
	link?: string;
}

export interface Proof {
	run: ProofRun | null;
	quotes: ProofQuote[];
}

export const PROOF: Proof = {
	run: null,
	quotes: [],
};

const isoDay = (value: string) => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isLink = (value: string) => {
	if (value.startsWith('/')) return !value.startsWith('//');
	try {
		return new URL(value).protocol === 'https:';
	} catch {
		return false;
	}
};

/** Every reason the config is not fit to show. An empty list means it is valid. */
export function proofProblems(proof: Proof): string[] {
	const problems: string[] = [];
	const filled = (where: string, value: unknown) => {
		if (typeof value !== 'string' || value.trim() === '') problems.push(`${where} is empty`);
		return typeof value === 'string' && value.trim() !== '';
	};
	const link = (where: string, value: unknown) => {
		if (filled(where, value) && !isLink(value as string)) problems.push(`${where} must be site-relative or https`);
	};
	const { run } = proof;
	if (run) {
		if (filled('run.date', run.date) && !isoDay(run.date)) problems.push('run.date must be a YYYY-MM-DD date');
		filled('run.title', run.title);
		filled('run.summary', run.summary);
		link('run.video.src', run.video?.src);
		link('run.video.poster', run.video?.poster);
		link('run.receipt', run.receipt);
	}
	proof.quotes.forEach((q, i) => {
		for (const key of ['quote', 'name', 'role', 'company'] as const) filled(`quotes[${i}].${key}`, q[key]);
		if (q.link !== undefined) link(`quotes[${i}].link`, q.link);
	});
	return problems;
}

/** True when there is real content to show, and all of it is valid. */
export function proofReady(proof: Proof): boolean {
	return (proof.run !== null || proof.quotes.length > 0) && proofProblems(proof).length === 0;
}
