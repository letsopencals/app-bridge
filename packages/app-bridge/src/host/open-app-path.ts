import { MAX_ID } from '../internal/fields';
import { normalisedPath } from '../protocol/path';

/** The app's handle as one encoded URL segment, the way the dashboard links `/apps/<handle>`; null when unusable. */
function handleSegment(appHandle: unknown): string | null {
	if (typeof appHandle !== 'string' || appHandle === '' || appHandle.length > MAX_ID) return null;
	if (appHandle === '.' || appHandle === '..') return null;
	return encodeURIComponent(appHandle);
}

/**
 * The dashboard path an extension's `open-app` leads to: `/apps/<appHandle>` followed by `path` (the app's home
 * without one). The handle is encoded as one segment. Null when the handle is empty or a dot segment, or the path
 * is not normalised, so the result never leaves `/apps/<appHandle>`.
 *
 * @example
 * ```ts
 * openAppPath('zoom', '/meetings/42?tab=notes'); // '/apps/zoom/meetings/42?tab=notes'
 * openAppPath('zoom', '/../settings'); // null
 * ```
 */
export function openAppPath(appHandle: string, path?: string): string | null {
	const segment = handleSegment(appHandle);
	if (segment === null) return null;
	const base = `/apps/${segment}`;
	if (path === undefined) return base;

	const normalised = normalisedPath(path);
	if (normalised === null) return null;
	// `/`, `/?q` and `/#x` are the app's home: no slash is added after the handle.
	return /^\/(?:[?#]|$)/.test(normalised) ? base + normalised.slice(1) : base + normalised;
}
