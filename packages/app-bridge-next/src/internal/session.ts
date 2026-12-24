import type { SessionClaims } from '@opencals/app-bridge/server';
import type { AppSession } from '../session/types';

/**
 * Where a session keeps the raw token it was verified from, needed only to exchange it for an Admin API token.
 *
 * A registered symbol, so every copy of this module reads it: Next bundles the package once per entry (the proxy,
 * each route handler, the pages), and a session read in one bundle is often exchanged in another. The property is a
 * non-enumerable getter, so `JSON.stringify`, `util.inspect` (even with hidden properties), `%o`, a spread and
 * React's serialization never include the token.
 */
const SUBJECT_TOKEN = Symbol.for('opencals.sessionToken');

/** A session from claims verified from `token`. */
export function toSession(claims: SessionClaims, token: string): AppSession {
	const session: AppSession = {
		storeId: claims.dest,
		userId: claims.sub,
		level: claims.lvl,
		sid: claims.sid,
		expiresAt: claims.exp,
		claims,
	};
	// A getter, not a value: `%o` and `inspect` with hidden properties show a getter without calling it.
	Object.defineProperty(session, SUBJECT_TOKEN, { get: () => token, enumerable: false });

	return session;
}

/** The session token a session was verified from; only sessions this package made have one. */
export function subjectTokenOf(session: AppSession): string {
	const token = (session as { [SUBJECT_TOKEN]?: unknown })[SUBJECT_TOKEN];

	if (typeof token !== 'string' || !token) {
		throw new TypeError('This session was not read by authenticate() or action()');
	}

	return token;
}
