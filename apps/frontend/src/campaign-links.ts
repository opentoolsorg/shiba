/**
 * Tidies the tracking tags on campaign links, so one campaign does not show as three in a report.
 * Tags are lower case with hyphens. Nothing else in the link changes.
 */
export interface CampaignLink {
  original: string;
  /** The tidy link, or null when the line is not a web link. */
  tidy: string | null;
  /** Tags the link still needs. Only the person knows their values. */
  missing: string[];
}

const NEEDED = ["utm_source", "utm_medium", "utm_campaign"];

/** Ad platforms fill in {campaignid} and {{campaign.name}}, so those must stay as they are. */
const tidyValue = (value: string) =>
  /[{}]/.test(value) ? value : value.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-{2,}/g, "-");

function tidyLink(original: string): CampaignLink {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(original) ? original : `https://${original}`);
  } catch {
    return { original, tidy: null, missing: [] };
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return { original, tidy: null, missing: [] };
  const kept: string[] = [];
  const tags = new Map<string, string>();
  // The other parts stay exactly as they were written, because a site can depend on their form.
  for (const part of url.search.slice(1).split("&").filter(Boolean)) {
    const [entry] = new URLSearchParams(part);
    const name = entry?.[0].trim().toLowerCase() ?? "";
    if (!name.startsWith("utm_")) kept.push(part);
    else if (entry && !tags.get(name)) tags.set(name, tidyValue(entry[1]));
  }
  const written = [...tags].filter(([, value]) => value).map(([name, value]) => `${name}=${encodeURIComponent(value).replace(/%7B/g, "{").replace(/%7D/g, "}")}`);
  url.search = [...kept, ...written].join("&");
  return { original, tidy: url.href, missing: NEEDED.filter((name) => !tags.get(name)) };
}

export const tidyCampaignLinks = (text: string): CampaignLink[] =>
  text.split(/\s*\n\s*/).map((line) => line.trim()).filter(Boolean).map(tidyLink);
