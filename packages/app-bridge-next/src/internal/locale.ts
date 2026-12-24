/**
 * The request header the app's own requests carry the member's language in, set by the script `<OpencalsHead>`
 * writes. The proxy reads it on requests that aren't the first load (client navigations, server actions, route
 * fetches) and hands it on as `HANDED_LOCALE_HEADER`.
 */
export const LOCALE_HEADER = 'x-opencals-locale';

/**
 * The request header the proxy hands the member's language on in, for `opencals.locale()`: the first load's
 * `locale` query value, else `LOCALE_HEADER`. The proxy sets it on every request, to the empty string when neither
 * is a well-formed language tag, so a copy the request came with never reaches the page.
 */
export const HANDED_LOCALE_HEADER = 'x-opencals-handed-locale';

/** The language every app has, and the answer for a language it doesn't. */
export const FALLBACK_LOCALE = 'en';

/** A language tag such as `de`, `pt-BR` or `zh_Hant_TW`; anything else (markup, long junk) is refused unread. */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8}){0,3}$/;

/** Norwegian Bokmål and Nynorsk are the dashboard's `no`. */
const ALIASES: Record<string, string> = { nb: 'no', nn: 'no' };

/** The value when it has the shape of a language tag, else null. */
export function wellFormedLocale(value: string | null | undefined): string | null {
	const trimmed = value?.trim() ?? '';

	return LANGUAGE_TAG.test(trimmed) ? trimmed : null;
}

/**
 * The app's locale for a language tag: an exact match (`pt-BR` when the app has `pt-BR`), else its base language
 * (`de-AT` is `de`), else English. Case and `_` or `-` don't matter.
 */
export function supportedLocale(value: string | null | undefined, supported: readonly string[]): string {
	const tag = wellFormedLocale(value)?.toLowerCase().replaceAll('_', '-');

	if (!tag) {
		return FALLBACK_LOCALE;
	}

	const base = tag.split('-')[0] ?? '';
	const candidates = [tag, ALIASES[base] ?? base];

	for (const candidate of candidates) {
		const match = supported.find((locale) => locale.toLowerCase().replaceAll('_', '-') === candidate);

		if (match) {
			return match;
		}
	}

	return FALLBACK_LOCALE;
}
