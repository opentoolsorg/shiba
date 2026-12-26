import type { Coat } from '../lib/crew';

/** One group on the Agents page. An agent is a job from use-cases.ts or an employee template from `templates/`. */
export interface AgentGroup {
	/** The value of `?group=` in the address. */
	id: string;
	name: string;
	/** One line for the menu. */
	menu: string;
	coat: Coat;
	/** Slugs, the best ones first. The page shows the first six until the visitor opens the group. */
	agents: string[];
}

/** Each job and each template is in one group only. `test/agents.test.ts` fails when a new one has no group. */
export const AGENT_GROUPS: AgentGroup[] = [
	{
		id: 'sales', name: 'Sales', menu: 'Calls, quotes and new enquiries', coat: 'sales',
		agents: ['call-follow-up', 'leads', 'proposal-writer', 'estimate-writer', 'quote-follow-up-writer', 'crm', 'enquiry-reply-writer', 'sales-report'],
	},
	{
		id: 'marketing', name: 'Marketing', menu: 'Reports, posts and product texts', coat: 'marketing',
		agents: ['client-report-writer', 'content', 'ads', 'social-post-writer', 'seo', 'product-copywriter', 'market-watch', 'listing-writer', 'competitor-watch'],
	},
	{
		id: 'customers', name: 'Customers', menu: 'Replies, reviews and updates', coat: 'support',
		agents: ['support', 'customer-reply-writer', 'review-reply-writer', 'store', 'client-update-writer', 'front-desk-writer', 'support-triage', 'notice-writer', 'itinerary-writer'],
	},
	{
		id: 'office', name: 'Office', menu: 'Meetings, notes and papers', coat: 'operations',
		agents: ['meeting-prep', 'chief-of-staff', 'notes-to-tasks-writer', 'document-request-writer', 'intake-brief-writer', 'procedure-writer', 'job-ad-writer', 'supplier-message-writer', 'viewing-notes-writer', 'lesson-planner', 'standup-summarizer', 'slack-digester', 'slack-coworker', 'roster-manager'],
	},
	{
		id: 'money', name: 'Money and data', menu: 'Bills, reminders and numbers', coat: 'research',
		agents: ['data', 'bills', 'payment-reminder-writer'],
	},
	{
		id: 'software', name: 'Software', menu: 'Small fixes, reviews and specs', coat: 'engineering',
		agents: ['coding-coworker', 'pr-reviewer', 'product-spec-writer', 'prototype-builder', 'reason-engineering-lead'],
	},
];
