import type { OAuthPopupOutcomePhase } from '../react/types';

/** How often the frame asks for the outcome while the provider is open. */
export const POLL_INTERVAL_MS = 2000;
/** The longest wait between asks after failed requests (doubling from the interval). */
export const MAX_POLL_BACKOFF_MS = 30_000;
/** The server forgets a flow after 10 minutes; polling stops a little before. */
export const POLL_LIMIT_MS = 9 * 60 * 1000;

export interface PollOptions {
	/** The flow's `state`. */
	state: string;
	/** The status route. */
	statusPath: string;
	fetch: typeof fetch;
	sleep(ms: number): Promise<void>;
	now(): number;
	/** False once another click started a new flow or the page went away: the poll stops without an outcome. */
	isCurrent(): boolean;
}

/**
 * Asks the server for the flow's outcome until it has one or the flow can no longer finish. A request that fails or
 * answers something unreadable (a dropped connection, a 5xx page) is asked again, waiting longer each time; only the
 * server's answer ends the poll, so the member's provider window is never given up on early. Null when superseded.
 */
export async function pollConsent(options: PollOptions): Promise<OAuthPopupOutcomePhase | null> {
	const deadline = options.now() + POLL_LIMIT_MS;
	let delay = POLL_INTERVAL_MS;

	while (options.isCurrent() && options.now() < deadline) {
		await options.sleep(delay);

		if (!options.isCurrent()) {
			return null;
		}

		const answer = await askOnce(options.state, options.statusPath, options.fetch);

		if (answer === 'pending') {
			delay = POLL_INTERVAL_MS;
		} else if (answer === 'unreadable') {
			delay = Math.min(delay * 2, MAX_POLL_BACKOFF_MS);
		} else {
			return answer;
		}
	}

	return options.isCurrent() ? { phase: 'failed', reason: 'expired' } : null;
}

/** One ask: the outcome, `pending`, or `unreadable` (a failed request or an answer that isn't the route's). */
export async function askOnce(
	state: string,
	statusPath: string,
	fetchImpl: typeof fetch,
): Promise<OAuthPopupOutcomePhase | 'pending' | 'unreadable'> {
	try {
		const response = await fetchImpl(statusPath, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ state }),
			cache: 'no-store',
		});

		// The server forgot the flow (expired), or it was never this session's.
		if (response.status === 404) {
			return { phase: 'failed', reason: 'expired' };
		}

		const body = response.ok ? ((await response.json()) as { status?: unknown; reason?: unknown }) : null;

		return readAnswer(body);
	} catch {
		return 'unreadable';
	}
}

function readAnswer(
	body: { status?: unknown; reason?: unknown } | null,
): OAuthPopupOutcomePhase | 'pending' | 'unreadable' {
	if (body?.status === 'connected') {
		return { phase: 'connected' };
	}

	if (body?.status === 'failed') {
		return { phase: 'failed', reason: typeof body.reason === 'string' ? body.reason : 'failed' };
	}

	return body?.status === 'pending' ? 'pending' : 'unreadable';
}
