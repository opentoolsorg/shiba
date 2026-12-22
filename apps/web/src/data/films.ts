import type { FilmSpec } from '../lib/film';

/** The made-up jobs that the films show. No customer, number or result here is real. */
export const JOB_FILMS = {
  marketing: { kind: "job", coat: "marketing", name: "Marketing", ask: "Turn our launch notes into a landing page draft.", title: "Launch page draft", plan: ["Read the launch notes", "Write one page", "Mark claims with no proof"], file: "launch-page.docx", head: "Shirts that last ten summers", flag: "Ten summers is not in your notes.", why: "Check this claim" },
  report: { kind: "job", coat: "marketing", name: "Marketing", ask: "Write the October report for our client.", title: "October client report", plan: ["Read the delivery notes", "Write one page", "Mark numbers with no source"], file: "october-report.docx", head: "October in one page", flag: "Orders went up by a third.", why: "No source for this number" },
  store: { kind: "job", coat: "operations", name: "Operations", ask: "Check this product export before we launch.", title: "Launch check", plan: ["Compare it with the checklist", "List what is missing", "Draft a fix for each gap"], file: "launch-gaps.xlsx", head: "Three products are not ready", flag: "LINEN-04 has no care instructions.", why: "Hold this listing" },
  consult: { kind: "job", coat: "research", name: "Research", ask: "Turn my call notes into a recap with actions.", title: "Session recap", plan: ["Read the call notes", "List what you agreed", "Mark what is not clear"], file: "session-recap.docx", head: "What we agreed on Tuesday", flag: "The start date is not in the notes.", why: "Ask the client" },
  local: { kind: "job", coat: "sales", name: "Sales", ask: "Draft a follow-up for each quote with no answer.", title: "Quote follow-ups", plan: ["List the open quotes", "Draft one note for each", "Leave every note unsent"], file: "follow-ups.docx", head: "Two quotes need a nudge", flag: "I can hold the date until Friday.", why: "Is this date right?" },
  software: { kind: "job", coat: "engineering", name: "Engineering", ask: "The settings page loses a draft on refresh. Fix it.", title: "Settings bug", plan: ["Find the cause", "Change the smallest part", "Add a test"], file: "Code change", head: "The draft now survives a refresh", flag: "One old browser is not tested.", why: "Your decision" },
} satisfies Record<string, FilmSpec>;

export type JobFilm = keyof typeof JOB_FILMS;
export const WEB_FILM: FilmSpec = { kind: 'web' };
export const CHAT_FILM: FilmSpec = { kind: 'chat' };
/** Connecting an app, a team room on two screens, and a question about a table. */
export const LINK_FILM: FilmSpec = { kind: 'link', coat: 'marketing' };
export const ROOM_FILM: FilmSpec = { kind: 'room', coat: 'marketing' };
export const DATA_FILM: FilmSpec = { kind: 'data', coat: 'research' };
/** A fact that waits for a yes, then sits on the record of a made-up project. */
export const BRAIN_FILM: FilmSpec = { kind: 'brain', coat: 'main' };
