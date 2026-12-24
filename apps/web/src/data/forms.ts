/**
 * Where a form of the website posts. Cloudflare Pages cannot forward a request to another host, so
 * on the public website it goes straight to the server. Everywhere else the same origin serves it.
 */
export const formUrl = (path: string): string => (location.hostname === 'tryshiba.dev' ? `https://app.tryshiba.dev${path}` : path);
