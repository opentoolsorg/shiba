import { BUSINESS_KITS, type BusinessType, type FirstWorkId, STARTER_PACKS } from "@shiba/shared";

/** What a new workspace can do first: the words on the choice, the shorter words on a Home starter, and the result it gives. */
export const FIRST_WORK: Record<FirstWorkId, { choice: string; starter: string; result: string }> = {
  call_followup: { choice: "Follow up after calls", starter: "Follow up after a call", result: "Paste one client call. Get a recap and an email to edit." },
  data_question: { choice: "Get answers from a spreadsheet", starter: "Ask a spreadsheet", result: "Give an export and ask one question. Get a number with its rows." },
  content_draft: { choice: "Write posts and newsletters", starter: "Write a post", result: "Give a short brief. Get a draft in your voice." },
  ad_report: { choice: "Read ad results", starter: "Read ad results", result: "Give an ad export. See what changed for each campaign." },
  seo_brief: { choice: "Improve a web page", starter: "Improve a web page", result: "Give a page and a search phrase. Get a brief for your writer." },
  meeting_prep: { choice: "Prepare for a meeting", starter: "Prepare for a meeting", result: "Give an invite and your notes. Get one page before the call." },
  chat: { choice: "Ask an AI employee", starter: "Ask an AI employee", result: "Open a chat and pick the example, or write your own message. You get a draft to check." },
};

/** The steps of the setup on Home. The line under a result names the next one with the same words. */
export const SETUP_STEPS = {
  business: "Tell Shiba about your business",
  ai: "Connect your company's AI key",
  result: "Get your first result",
  app: "Connect one app",
  test: "Test an AI employee",
  invite: "Invite your team",
} as const;

type StarterJob = Exclude<FirstWorkId, "chat">;
const STARTERS: readonly StarterJob[] = ["call_followup", "data_question", "content_draft", "ad_report"];

/** A call is full of names and private details. A business that must keep them out gets the call job only when its pack names it. */
export const fitsBusiness = (job: FirstWorkId, business: BusinessType | undefined): boolean =>
  job !== "call_followup" || !business || !BUSINESS_KITS[business].keepOut || STARTER_PACKS[business].jobs.includes(job);

/** The four ready-made jobs on Home. The first jobs of the team's type of business come first. */
export function starterJobs(business: BusinessType | undefined): StarterJob[] {
  return [...new Set([...(business ? STARTER_PACKS[business].jobs : []), ...STARTERS])].filter((job) => fitsBusiness(job, business)).slice(0, 4);
}
