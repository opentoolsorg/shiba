import { isForbiddenEndpointHost } from "../../custom-endpoints.js";
import { assertPublicBrowserUrl } from "../../tools/browser-url.js";
import { JobError } from "../job-model.js";

/**
 * Only https. A public name can point at a private machine, and such a machine has no valid
 * certificate for that name.
 */
export function publicPageUrl(raw: string, base?: string): URL {
  const typed = raw.trim();
  const absolute = base || /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  const url = URL.parse(absolute, base);
  if (url?.protocol === "http:" && !url.port) url.protocol = "https:";
  try {
    if (!url || url.protocol !== "https:" || url.port) throw new Error("not a public page");
    assertPublicBrowserUrl(url.href);
    if (isForbiddenEndpointHost(url.hostname)) throw new Error("not a public page");
  } catch {
    throw new JobError("This is not the address of a public web page. Use one that starts with https://.", 400);
  }
  url.hash = "";
  return url;
}
