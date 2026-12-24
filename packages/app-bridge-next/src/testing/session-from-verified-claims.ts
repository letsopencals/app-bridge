import type { SessionClaims } from '@opencals/app-bridge/server';
import { toSession } from '../internal/session';
import type { AppSession } from '../session/types';

/**
 * A session for tests and local tools, as if `token` had been verified with these claims; the token store exchanges
 * `token` for it. Never use it on request data: it skips verification.
 */
export function sessionFromVerifiedClaims(claims: SessionClaims, token: string): AppSession {
	return toSession(claims, token);
}
