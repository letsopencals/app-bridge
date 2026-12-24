/** The Google Calendar app's poll, as `useOAuthPopup` runs it with its status path. */
import { pollConsent as poll, type PollOptions } from '../../../src/internal/consent-poll';
import type { OAuthPopupOutcomePhase } from '../../../src/react/types';

export { MAX_POLL_BACKOFF_MS, POLL_INTERVAL_MS, POLL_LIMIT_MS } from '../../../src/internal/consent-poll';

export function pollConsent(options: Omit<PollOptions, 'statusPath'>): Promise<OAuthPopupOutcomePhase | null> {
	return poll({ ...options, statusPath: '/api/google/consent-status' });
}
