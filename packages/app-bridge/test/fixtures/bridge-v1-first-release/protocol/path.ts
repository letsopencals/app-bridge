import { MAX_PATH } from '../internal/fields';

/**
 * Returns `path` when it is a normalised absolute path (with optional query and fragment), else null. Refuses
 * protocol-relative `//`, backslashes, whitespace and control characters, empty inner segments, and `.`/`..`
 * segments whether written plainly or percent-encoded, plus segments that decode to a slash or backslash.
 */
export function normalisedPath(path: unknown): string | null {
	if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH) return null;
	if (!path.startsWith('/') || path.startsWith('//')) return null;
	if (/[\s\\\u0000-\u001f\u007f]/.test(path)) return null;
	const pathname = path.split(/[?#]/, 1)[0];
	const segments = pathname.slice(1).split('/');
	for (let i = 0; i < segments.length; i++) {
		const segment = segments[i];
		if (segment === '') {
			if (i === segments.length - 1) continue;
			return null;
		}
		let decoded: string;
		try {
			decoded = decodeURIComponent(segment);
		} catch {
			return null;
		}
		if (decoded === '.' || decoded === '..' || /[/\\]/.test(decoded)) return null;
	}
	return path;
}
