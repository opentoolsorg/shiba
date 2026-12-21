import type { Coat } from '../lib/crew';

export interface CrewMember {
	id: Exclude<Coat, 'main'>;
	name: string;
	/** Previews: the template exists, but its full journey is still being verified. */
	soon?: boolean;
	line: string;
	does: string[];
	stop: string;
}

/** The employees that the website shows. */
export const CREW: CrewMember[] = [
  { id: "marketing", name: "Marketing", line: "Drafts from what you already know.", does: ["Landing pages and social posts from a brief", "Client reports from your notes", "A mark on every claim with no proof"], stop: "It does not post or send. That is your decision." },
  { id: "operations", name: "Operations", line: "Checks the list, so you do not have to.", does: ["Product exports against a checklist", "Runbooks and handoffs", "Weekly routines that wait for your yes"], stop: "It does not change your store or your records by itself." },
  { id: "research", name: "Research", line: "Reads it all, then gives you one page.", does: ["Supplier and tool comparisons", "Short briefs with their sources", "A list of what is still not known"], stop: "It says so when the answer is not in the material." },
  { id: "engineering", name: "Engineering", line: "Small fixes you can review.", does: ["A clear bug, with a test", "A branch you can read", "Docs that match the code"], stop: "A pull request needs a second yes from you." },
  { id: "sales", name: "Sales", soon: true, line: "Drafts for quotes that went quiet.", does: ["Account briefs from what you supply", "Follow-up drafts", "A list of open quotes"], stop: "It never sends a message for you by itself." },
  { id: "support", name: "Support", soon: true, line: "Reply drafts in your own words.", does: ["Drafts from your written policies", "Questions sorted by type", "A flag on the ones that need you"], stop: "A person edits and sends each reply." },
];
