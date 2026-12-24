/** The team's booking page, for example a Cal.com address. While it is empty, the buttons go to GitHub. */
const CALL_URL: string = '';

/** The one way to reach an engineer. Every "talk to us" button on the website uses it. */
export const TALK = CALL_URL
	? { label: 'Book a call', href: CALL_URL, isPublic: false }
	: { label: 'Contact us on GitHub', href: 'https://github.com/opentoolsorg/shiba/issues', isPublic: true };

/** What it costs when our engineers build it. */
export const SETUP_PRICE = { from: '$1,500', care: '$300' };
