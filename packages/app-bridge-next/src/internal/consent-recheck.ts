import type { OAuthPopupOutcomePhase } from '../react/types';
import { askOnce, type PollOptions } from './consent-poll';
import { waitForConsent, type ConsentWaitOptions, type ConsentWaitOutcome } from './consent-wait';

/** How often the frame asks again after the closed notice. */
export const RECHECK_INTERVAL_MS = 5000;
/** How long it keeps asking: the server forgets a flow after 10 minutes. */
export const RECHECK_LIMIT_MS = 10 * 60 * 1000;

/**
 * Asks the server for the flow's outcome now and then after the popup read closed. A provider page that sends an
 * enforcing `Cross-Origin-Opener-Policy` cuts the frame's handle, so the popup can read closed while the member is
 * still signing in there. Answers the server's outcome once it has one; null when the flow can no longer finish
 * (the server forgot it, or the time is up) or when superseded, so the closed notice stays as it is.
 */
export async function recheckConsent(options: PollOptions): Promise<OAuthPopupOutcomePhase | null> {
	const deadline = options.now() + RECHECK_LIMIT_MS;

	while (options.isCurrent() && options.now() < deadline) {
		await options.sleep(RECHECK_INTERVAL_MS);

		if (!options.isCurrent()) {
			return null;
		}

		const answer = await askOnce(options.state, options.statusPath, options.fetch);

		if (answer === 'pending' || answer === 'unreadable') {
			continue;
		}

		// A flow the server forgot is one the member never finished: the closed notice already says enough.
		if (answer.phase === 'failed' && answer.reason === 'expired') {
			return null;
		}

		return answer;
	}

	return null;
}

/**
 * The whole wait for a flow's outcome, shown through `show` as it changes: the outcome, or the closed notice and
 * then, should the server report one within the recheck, the outcome after it. Shows nothing once superseded.
 */
export async function followConsent(
	options: ConsentWaitOptions,
	show: (phase: ConsentWaitOutcome) => void,
): Promise<void> {
	const outcome = await waitForConsent(options);

	if (!outcome || !options.isCurrent()) {
		return;
	}

	show(outcome);

	if (outcome.phase !== 'idle') {
		return;
	}

	const late = await recheckConsent(options);

	if (late && options.isCurrent()) {
		show(late);
	}
}
