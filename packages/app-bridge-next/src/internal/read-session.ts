import {
	readSessionToken,
	SessionTokenError,
	verifySessionToken,
	type VerifyOptions,
} from '@opencals/app-bridge/server';
import type { SessionTokenSource } from '../app/types';
import type { AppSession } from '../session/types';
import { ID_TOKEN_HEADER } from './id-token-header';
import { toSession } from './session';

/**
 * The session of a request, or null when it has none or its token is refused. The verification settings are read
 * only once a token came, so a request without one never fails on them. Throws when the JWKS can't be fetched.
 */
export async function readSession(
	headers: Headers,
	source: SessionTokenSource,
	verifyOptions: () => VerifyOptions,
): Promise<AppSession | null> {
	const token = sessionTokenOf(headers, source);

	if (!token) {
		return null;
	}

	try {
		return toSession(await verifySessionToken(token, verifyOptions()), token);
	} catch (error) {
		if (error instanceof SessionTokenError) {
			return null;
		}

		throw error;
	}
}

/** The request's session token, unverified, or null when it carries none. */
export function sessionTokenOf(headers: Headers, source: SessionTokenSource): string | null {
	// The proxy sets the header on every request; empty means the first load had no token.
	const handedOn = source === 'request' ? headers.get(ID_TOKEN_HEADER) : null;

	return readSessionToken(headers, handedOn ? new URLSearchParams({ id_token: handedOn }) : undefined) || null;
}

/**
 * Next's request headers, imported on use so this module also loads outside a Next server (tests, scripts). The
 * import resolves from the app, so it shares the app's Next instance and request scope.
 */
export async function requestHeaders(): Promise<Headers> {
	const { headers } = await import('next/headers.js');

	return new Headers(await headers());
}
