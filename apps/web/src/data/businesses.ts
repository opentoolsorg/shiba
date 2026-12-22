import type { Coat } from '../lib/crew';
import type { JobFilm } from './films';

export interface Business {
	/** Matches the slug in marketing-catalogs.ts, so the address stays /industries/<slug>/. */
	slug: string;
	name: string;
	coat: Coat;
	film: JobFilm;
	menu: string;
	title: string;
	lead: string;
	jobs: { title: string; text: string; coat: Coat }[];
	/** Steps that always wait for a person. */
	stays: string[];
}

/** The industries with a full page of their own. Other industries keep their shorter pages. */
export const BUSINESSES: Business[] = [
  { slug: "e-commerce", name: "Online shops", coat: "operations", film: "store", menu: "Listings, checks and reply drafts", title: "Your store, checked before it goes live.", lead: "Give Shiba an export and your checklist. It finds the gaps, drafts the fixes, and leaves the listing to you.",
    jobs: [{ title: "Product copy from a spec sheet", text: "A description draft, with the facts it used listed beside it.", coat: "marketing" }, { title: "A check of your catalogue", text: "Missing sizes, photos and prices, grouped by how many products they touch.", coat: "operations" }, { title: "Reply drafts for common questions", text: "Shipping, returns and sizing, written from your own policies.", coat: "support" }, { title: "A weekly stock note", text: "Fast movers, slow stock, and what needs a decision from you.", coat: "research" }], stays: ["Putting a listing live", "Changing a price", "Refunds", "Messages to customers"] },
  { slug: "agencies", name: "Agencies", coat: "marketing", film: "report", menu: "Client reports, briefs and drafts", title: "Client work, ready for your last look.", lead: "Reports, briefs and campaign drafts start from the notes you already have. A person checks each one before a client sees it.",
    jobs: [{ title: "The weekly client report", text: "Wins, misses and blockers, with a mark on numbers to check.", coat: "marketing" }, { title: "One brief for every new account", text: "Goals, limits, channels, dates, and what is still missing.", coat: "research" }, { title: "Campaign drafts from an agreed brief", text: "Copy and angles for each channel. Nothing goes live.", coat: "marketing" }, { title: "A clean handoff", text: "Files, open risks, and the decisions that are left.", coat: "operations" }], stays: ["Client logins", "Publishing", "Sending", "Payments"] },
  { slug: "consulting-coaching", name: "Consultants", coat: "research", film: "consult", menu: "Recaps, intake and proposals", title: "Less writing up. More time with clients.", lead: "Shiba turns your notes into recaps, intake briefs and proposal outlines. The advice stays yours.",
    jobs: [{ title: "A recap after each call", text: "What you agreed, who does it, and what is not clear.", coat: "research" }, { title: "An intake brief", text: "The form, the first call and the goals, on one page.", coat: "operations" }, { title: "A proposal outline", text: "Goals, work and dates. Fees stay blank for you.", coat: "marketing" }, { title: "A list of promises", text: "What each client agreed to, and what waits on them.", coat: "operations" }], stays: ["Your advice", "Fees and terms", "Contracts", "Messages to clients"] },
  { slug: "local-business", name: "Local businesses", coat: "sales", film: "local", menu: "Reviews, quotes and local posts", title: "The admin you do after closing time.", lead: "Review replies, quote follow-ups and local posts, drafted while you do the real job. You read them, then you send them.",
    jobs: [{ title: "Replies to reviews", text: "In your own tone, with a flag on the ones that need you.", coat: "support" }, { title: "Quote follow-ups", text: "Every open quote with its date, and a polite note for each.", coat: "sales" }, { title: "A post from a job note", text: "A short draft and a caption, ready for your yes.", coat: "marketing" }, { title: "A weekly summary", text: "Finished jobs, open jobs, and what customers said.", coat: "operations" }], stays: ["Posting", "Quoting a price", "Talking to customers", "Bookings"] },
  { slug: "engineering-teams", name: "Software teams", coat: "engineering", film: "software", menu: "Small fixes, tests and docs", title: "Small fixes, without the lost afternoon.", lead: "Give Shiba one clear bug and one repository. It returns a change you can read, a test, and what it did not check.",
    jobs: [{ title: "A small, clear bug", text: "A branch, the change, and a note on what is uncertain.", coat: "engineering" }, { title: "A failing test", text: "The check, the likely change, and a fix to look at.", coat: "engineering" }, { title: "A release checklist", text: "What is in it, what was tested, and what is still a risk.", coat: "operations" }, { title: "Docs that match the code", text: "A draft you can edit, next to the change.", coat: "research" }], stays: ["The pull request", "The merge", "The deploy", "Production"] },
];
