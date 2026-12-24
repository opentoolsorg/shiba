import { WORKSPACE_PLANS } from '@shiba/shared';
import { SETUP_PRICE } from './custom-agents';

/** One hour of the standard computer, from the rates in `apps/backend/src/sandbox-metering.ts`. Change both together. */
export const RUN_HOUR_USD = 0.22;

type Level = { priceUsd: number; creditUsd: number; maxPeople: number };
const { starter, business, scale } = WORKSPACE_PLANS;
const withHours = (level: Level) => ({
	...level,
	// Rounded down, because it is an estimate.
	hours: (Math.floor(level.creditUsd / RUN_HOUR_USD / 5) * 5).toLocaleString('en-US'),
	recommended: level === business,
});

/**
 * The prices of the Team plan, by size of the company. The app knows Starter, Business and Scale.
 * The other levels are planned only. They need a plan id in the app and a price in Stripe before a sale.
 */
export const TEAM_SIZES = [
	{ title: 'Small companies', badge: '', engineer: `Setup by an engineer is optional, from ${SETUP_PRICE.from}`, levels: [starter, business] },
	{ title: 'Mid-size companies', badge: 'With an engineer', engineer: 'Help from a forward deployed engineer', levels: [{ priceUsd: 199, creditUsd: 80, maxPeople: 40 }, scale] },
	{ title: 'Big companies', badge: 'Engineer with priority', engineer: 'Priority help from a forward deployed engineer', levels: [{ priceUsd: 499, creditUsd: 210, maxPeople: 80 }, { priceUsd: 999, creditUsd: 430, maxPeople: 100 }] },
].map((size) => ({ ...size, levels: size.levels.map(withHours) }));
/** The first price with help from an engineer, and the first price with priority. */
export const ENGINEER_FROM = TEAM_SIZES[1]!.levels[0]!.priceUsd;
export const PRIORITY_FROM = TEAM_SIZES[2]!.levels[0]!.priceUsd;

const levels = TEAM_SIZES.flatMap((size) => size.levels);
/** The pricing page opens with this level. */
export const FIRST_LEVEL = levels[0]!;
export const LAST_LEVEL = levels.at(-1)!;
