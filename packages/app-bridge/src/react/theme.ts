import type { ColorScheme } from '../protocol/types';

const THEME_TOKEN = /^[a-z0-9-]+$/i;

/**
 * Sets the theme's tokens as CSS variables, and the colour scheme, on `<html>` after removing what `previous` set;
 * returns what it set.
 *
 * @internal
 */
export function applyTheme(theme: Record<string, string>, colorScheme: ColorScheme | undefined, previous: readonly string[]): string[] {
	const style = document.documentElement.style;
	for (const name of previous) style.removeProperty(name);
	const set: string[] = [];
	for (const [name, value] of Object.entries(theme)) {
		if (!THEME_TOKEN.test(name)) continue;
		style.setProperty(`--${name}`, value);
		set.push(`--${name}`);
	}
	// The dashboard's colour scheme: with a different one the browser paints this frame on an opaque canvas.
	if (colorScheme) {
		style.setProperty('color-scheme', colorScheme);
		set.push('color-scheme');
	}
	return set;
}
