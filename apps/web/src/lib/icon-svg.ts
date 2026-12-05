import type { IconSvgObject } from '../data/marketing-navigation';

const escapeAttr = (value: string | number) =>
	String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const attributeName = (name: string) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());

/** Serializes a Hugeicons icon object to a decorative inline SVG string. */
export function renderIconSvg(icon: IconSvgObject): string {
	const children = icon
		.map(([tag, attrs]) => {
			const serialized = Object.entries(attrs)
				.filter(([name]) => name !== 'key')
				.map(([name, value]) => attributeName(name) + '="' + escapeAttr(value) + '"')
				.join(' ');
			return '<' + tag + ' ' + serialized + '></' + tag + '>';
		})
		.join('');
	return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">' + children + '</svg>';
}
