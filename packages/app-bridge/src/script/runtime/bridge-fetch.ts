import { isSameOrigin, replayable, setsOwnAuthorization, withAuthorization, type FetchInput } from './request';
import type { TokenSource } from './token-source';

/** The patched `fetch`. */
export type BridgeFetch = (input: FetchInput, init?: RequestInit) => Promise<Response>;

/**
 * Wraps `nativeFetch` so same-origin requests carry the session token. A 401 (say the URL token expired before the
 * script ran) gets one retry with a fresh token, unless the app set its own Authorization or the body can't be
 * replayed. Requests to other origins pass through untouched.
 */
export function createBridgeFetch(nativeFetch: typeof fetch, tokens: TokenSource): BridgeFetch {
	/** `fetch` with the session token on same-origin requests; without one when no token can be had. */
	function authorizedFetch(input: FetchInput, init: RequestInit | undefined): Promise<Response> {
		if (!isSameOrigin(input)) return nativeFetch.call(window, input, init);
		return tokens.getToken().then(
			(jwt) => nativeFetch.call(window, input, withAuthorization(input, init, jwt)),
			() => nativeFetch.call(window, input, init),
		);
	}

	return function fetchWithRetry(input, init) {
		if (!isSameOrigin(input)) return nativeFetch.call(window, input, init);
		const retry = replayable(input, init);
		return authorizedFetch(input, init).then((response) => {
			if (response.status !== 401 || !retry || setsOwnAuthorization(input, init)) return response;
			return tokens.requestToken().then(
				() => authorizedFetch(retry.input, init),
				() => response,
			);
		});
	};
}
