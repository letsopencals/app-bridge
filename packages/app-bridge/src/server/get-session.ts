import { SessionTokenError } from './errors';
import { readSessionToken } from './read-session-token';
import type { GetSessionOptions, Session, SessionClaims } from './types';
import { assertVerifyOptions, verifySessionToken } from './verify-session-token';

/** The claims, plus the `ext` claim spelled out as `extension` when the token is bound to a record. */
function sessionOf(claims: SessionClaims): Session {
	if (!claims.ext) return claims;
	const { tgt, h, rid } = claims.ext;
	return { ...claims, extension: { target: tgt, handle: h, resourceId: rid } };
}

/**
 * The session of a request, or null when it has none or it is refused. Reads the `Authorization: Bearer` header
 * first (fetches patched by the head script) and falls back to `id_token` in `searchParams` (the first document
 * load). A malformed Bearer header gets null without looking at `id_token`; other schemes are ignored. A token
 * minted for an extension frame also gives `session.extension`. Throws a `TypeError` when `jwksUrl`, `issuer` or
 * `audience` is empty, with or without a token.
 */
export async function getSession(options: GetSessionOptions): Promise<Session | null> {
	const { headers, searchParams, ...verify } = options;
	assertVerifyOptions(verify);
	const token = readSessionToken(headers, searchParams);
	if (!token) return null;
	try {
		return sessionOf(await verifySessionToken(token, verify));
	} catch (error) {
		if (error instanceof SessionTokenError) return null;
		throw error;
	}
}
