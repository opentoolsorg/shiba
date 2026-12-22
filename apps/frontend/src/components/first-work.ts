import type { FirstWorkId } from "@shiba/shared";

/** What a new workspace can do first: the words on the choice, and the result it gives. */
export const FIRST_WORK: Record<FirstWorkId, { choice: string; result: string }> = {
  call_followup: { choice: "Follow up after calls", result: "Paste one client call. Get a recap and an email to edit." },
  data_question: { choice: "Get answers from a spreadsheet", result: "Give an export and ask one question. Get a number with its rows." },
  content_draft: { choice: "Write posts and newsletters", result: "Give a short brief. Get a draft in your voice." },
  ad_report: { choice: "Read ad results", result: "Give an ad export. See what changed for each campaign." },
  seo_brief: { choice: "Improve a web page", result: "Give a page and a search phrase. Get a brief for your writer." },
  meeting_prep: { choice: "Prepare for a meeting", result: "Give an invite and your notes. Get one page before the call." },
  chat: { choice: "Something else", result: "Tell an AI employee what you need, in your own words." },
};
