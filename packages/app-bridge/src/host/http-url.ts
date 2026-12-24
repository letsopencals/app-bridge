import { MAX_PATH } from '../internal/fields';

/**
 * Returns `url` when it is an absolute http(s) URL without credentials, whitespace or control characters.
 *
 * @internal
 */
export function httpUrl(url: unknown): string | null {
	if (typeof url !== 'string' || url.length > MAX_PATH || /[\s\\\u0000-\u001f\u007f]/.test(url)) return null;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
	if (parsed.username !== '' || parsed.password !== '') return null;
	return url;
}
