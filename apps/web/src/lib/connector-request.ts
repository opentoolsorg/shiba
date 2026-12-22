// The "ask for an app" links. Kept apart from the app data, so the browser does not load the catalog.
export const REQUEST_URL = 'https://github.com/opentoolsorg/shiba/issues/new';
export const REQUEST_BODY = 'What do you want an employee to do with this app?';
export const requestTitle = (name: string): string => `App request: ${name}`;

/** A new, unsent issue on Shiba's public GitHub page. The person reads it and sends it there. */
export const requestLink = (name: string): string =>
	`${REQUEST_URL}?title=${encodeURIComponent(requestTitle(name))}&body=${encodeURIComponent(REQUEST_BODY)}`;
