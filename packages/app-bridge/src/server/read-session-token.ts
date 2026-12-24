import { bearerToken } from '../internal/bearer';

/**
 * The session token a request carries, unverified: the `Authorization: Bearer` token when there is one (requests
 * the head script patches), else the `id_token` of `searchParams` (the first document load). A malformed Bearer
 * header gets null without looking at `id_token`; an `Authorization` header with another scheme, such as Basic, is
 * ignored. Verify the token with `verifySessionToken` before trusting it.
 */
export function readSessionToken(headers: Headers, searchParams?: URLSearchParams): string | null {
	const bearer = bearerToken(headers);
	const token = bearer === undefined ? searchParams?.get('id_token') : bearer;
	return token || null;
}
