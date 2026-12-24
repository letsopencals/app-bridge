import { normalisedPath } from '../protocol/path';

const REDIRECT_PREFIX = 'opencals://admin';

/**
 * First segments a redirect may not reach: another app (`apps`), the dashboard's route handlers (`api`, which hold
 * sign-out among others), app authorization (`oauth`), and the pages that accept or link something with one click
 * (`auth`: Shopify link, email verification, SSO; `invite`). `/organizations/invite` is refused too.
 */
const REDIRECT_REFUSED = new Set(['apps', 'api', 'oauth', 'auth', 'invite']);

/** The path's segment at `index` (0 is the first), decoded and lower-cased; null when it can't be decoded. */
function segmentAt(path: string, index: number): string | null {
	const segment = path.split(/[?#]/, 1)[0].split('/')[index + 1] ?? '';
	try {
		return decodeURIComponent(segment).toLowerCase();
	} catch {
		return null;
	}
}

/**
 * True when the path's first segment is `apps`: another embedded app's page in the dashboard.
 *
 * @internal
 */
export function isAppsPath(path: string): boolean {
	const first = segmentAt(path, 0);
	return first === null || first === 'apps';
}

function isRefusedRedirect(path: string): boolean {
	const first = segmentAt(path, 0);
	if (first === null || REDIRECT_REFUSED.has(first)) return true;
	const second = segmentAt(path, 1);
	return first === 'organizations' && (second === null || second === 'invite');
}

/**
 * Maps a redirect target `opencals://admin/<path>` to the dashboard path `/<path>`. Null when the target has
 * another form, the path is not normalised, or it points under a refused segment (`apps`, `api`, `oauth`, `auth`,
 * `invite`, or `/organizations/invite`), in any case, encoded or not.
 */
export function dashboardPathFromRedirect(to: unknown): string | null {
	if (typeof to !== 'string' || !to.startsWith(REDIRECT_PREFIX)) return null;
	const rest = to.slice(REDIRECT_PREFIX.length);
	const path = rest === '' ? '/' : normalisedPath(rest);
	if (path === null || isRefusedRedirect(path)) return null;
	return path;
}
