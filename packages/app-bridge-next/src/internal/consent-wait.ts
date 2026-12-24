import type { OAuthPopupPhase } from '../react/types';
import { askOnce, pollConsent, type PollOptions } from './consent-poll';

/** How often the frame checks whether the member closed the popup. */
export const CLOSED_CHECK_MS = 500;
/**
 * How long after the popup closed the frame keeps polling before it asks one last time: a callback that was still
 * finishing as the window closed lands in this time.
 */
export const CLOSED_GRACE_MS = 2000;

/** How a wait for the consent ended: an outcome, or back to idle because the member closed the popup first. */
export type ConsentWaitOutcome = Extract<
	OAuthPopupPhase,
	{ phase: 'connected' } | { phase: 'failed' } | { phase: 'idle' }
>;

export interface ConsentWaitOptions extends PollOptions {
	/** Whether the flow's popup is closed now (false while there is no popup to watch). */
	isPopupClosed(): boolean;
}

type Settled =
	{ kind: 'outcome'; outcome: ConsentWaitOutcome | null } | { kind: 'popup_closed' } | { kind: 'grace_over' };

/**
 * Polls for the flow's outcome while watching the popup. The server's answer always decides: once the popup reads
 * closed, polling goes on for a short grace, then the server is asked once more; only when it still has no outcome
 * does the wait end as idle with the `popup_closed` notice. The flow itself is left to expire on the server. Null
 * when superseded (another click, or the page went away).
 */
export async function waitForConsent(options: ConsentWaitOptions): Promise<ConsentWaitOutcome | null> {
	let isSettled = false;
	const isLive = () => options.isCurrent() && !isSettled;
	const polled = pollConsent({ ...options, isCurrent: isLive }).then((outcome): Settled => ({
		kind: 'outcome',
		outcome,
	}));
	const closed = watchClosed(options, isLive).then((isClosed): Settled | Promise<Settled> =>
		isClosed ? { kind: 'popup_closed' } : polled,
	);

	const first = await Promise.race([polled, closed]);

	if (first.kind === 'outcome') {
		isSettled = true;
		return first.outcome;
	}

	const graceOver = options.sleep(CLOSED_GRACE_MS).then((): Settled => ({ kind: 'grace_over' }));
	const afterGrace = await Promise.race([polled, graceOver]);
	isSettled = true;

	if (afterGrace.kind === 'outcome') {
		return afterGrace.outcome;
	}

	if (!options.isCurrent()) {
		return null;
	}

	const answer = await askOnce(options.state, options.statusPath, options.fetch);

	if (!options.isCurrent()) {
		return null;
	}

	return answer === 'pending' || answer === 'unreadable' ? { phase: 'idle', notice: 'popup_closed' } : answer;
}

/** True once the popup reads closed; false when the wait stopped first. */
async function watchClosed(options: ConsentWaitOptions, isLive: () => boolean): Promise<boolean> {
	while (isLive()) {
		if (options.isPopupClosed()) {
			return true;
		}

		await options.sleep(CLOSED_CHECK_MS);
	}

	return false;
}
