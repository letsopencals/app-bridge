import type { Unauthorized } from '../app/types';
// Declares `window.__opencalsBridge`, which the head script sets.
import type {} from '@opencals/app-bridge/script';

/**
 * Runs a server action; when the server refused the session token (expired in flight, or a clock off by a few
 * seconds) it gets a fresh one from the dashboard and runs the action once more. A second refusal is answered as is.
 */
export async function callWithFreshToken<R>(call: () => Promise<R>): Promise<R> {
	const first = await call();

	if (!isUnauthorized(first)) {
		return first;
	}

	await window.__opencalsBridge?.refreshToken();

	return call();
}

export function isUnauthorized(value: unknown): value is Unauthorized {
	return (
		typeof value === 'object' &&
		value !== null &&
		(value as { ok?: unknown }).ok === false &&
		(value as { error?: unknown }).error === 'unauthorized'
	);
}
