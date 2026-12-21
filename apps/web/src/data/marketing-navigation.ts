export type IconSvgObject = readonly (readonly [
	string,
	{ readonly [key: string]: string | number },
])[];

/** One line for an industry: its tagline when set, otherwise its summary. */
export const industryTagline = (item: { tagline?: string; summary: string }): string => item.tagline ?? item.summary;
