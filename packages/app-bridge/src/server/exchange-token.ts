import { isLoopbackHost } from '../internal/origin';
import { TokenExchangeError } from './errors';
import type { ExchangeTokenOptions, ExchangeTokenResult, TokenKind } from './types';

const EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange';
const ID_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:id_token';
const REQUESTED_TOKEN_TYPES: Record<TokenKind, string> = {
	personal: 'urn:opencals:params:oauth:token-type:personal-access-token',
	store: 'urn:opencals:params:oauth:token-type:store-access-token',
};
const EXCHANGE_TIMEOUT_MS = 10_000;

/** The token endpoint as a URL: https, or http only on a loopback host for local development. */
function tokenEndpoint(tokenUrl: string): URL {
	let url: URL | null = null;
	try {
		url = new URL(tokenUrl);
	} catch {
		url = null;
	}
	if (!url || !(url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname)))) {
		throw new TypeError(`tokenUrl must be an https URL (http only for localhost), got ${JSON.stringify(tokenUrl)}`);
	}
	return url;
}

/**
 * Exchanges a session token for an Admin API token at the app's OAuth token endpoint (RFC 8693 grant, client
 * credentials in the form body). `kind` picks a personal (member) or store token. `expiresIn` is null when the
 * response has no `expires_in`, meaning the token does not expire; reuse it until the API answers 401. Throws
 * `TokenExchangeError` on a refusal, a response without `access_token`, or an `expires_in` that is not a positive
 * number. `tokenUrl` must be https (http only for localhost), and a redirect fails the request instead of sending
 * the client secret on to another URL.
 */
export async function exchangeToken(options: ExchangeTokenOptions): Promise<ExchangeTokenResult> {
	const endpoint = tokenEndpoint(options.tokenUrl);
	const body = new URLSearchParams({
		grant_type: EXCHANGE_GRANT,
		client_id: options.clientId,
		client_secret: options.clientSecret,
		subject_token: options.subjectToken,
		subject_token_type: ID_TOKEN_TYPE,
		requested_token_type: REQUESTED_TOKEN_TYPES[options.kind],
	});
	let response: Response;
	try {
		response = await fetch(endpoint, {
			method: 'POST',
			redirect: 'error',
			headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
			body,
			cache: 'no-store',
			signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
		});
	} catch (error) {
		throw new TokenExchangeError(0, 'request_failed', error instanceof Error ? error.message : String(error));
	}
	const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
	if (!response.ok) {
		const error = typeof raw?.error === 'string' ? raw.error : 'invalid_response';
		const description = typeof raw?.error_description === 'string' ? raw.error_description : undefined;
		throw new TokenExchangeError(response.status, error, description);
	}
	if (!raw || typeof raw.access_token !== 'string' || raw.access_token === '') {
		throw new TokenExchangeError(response.status, 'invalid_response', 'Token response has no access_token');
	}
	const expiresIn = raw.expires_in;
	if (expiresIn !== undefined && (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0)) {
		throw new TokenExchangeError(response.status, 'invalid_response', 'Token response has an expires_in that is not a positive number');
	}
	return {
		accessToken: raw.access_token,
		expiresIn: expiresIn ?? null,
		scope: typeof raw.scope === 'string' ? raw.scope : undefined,
		raw,
	};
}
