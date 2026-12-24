/*
 * Pure helpers for the fetch wrapper: which requests get the session token, and whether a request can be sent a
 * second time.
 */

/** The request input of `fetch`. */
export type FetchInput = RequestInfo | URL;

/** A copy of a request's input for a second attempt. */
export interface Replay {
	input: FetchInput;
}

/** True when the request goes to the app's own origin, the only one that gets the session token. */
export function isSameOrigin(input: FetchInput): boolean {
	try {
		const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		return new URL(href, window.location.href).origin === window.location.origin;
	} catch {
		return false;
	}
}

/** The headers the request would be sent with: `init.headers` when given, else those of a `Request` input. */
function headersOf(input: FetchInput, init: RequestInit | undefined): Headers {
	const source = init && init.headers !== undefined ? init.headers : input instanceof Request ? input.headers : undefined;
	return new Headers(source);
}

/** `init` with `Authorization: Bearer <jwt>` added, unless the app set its own Authorization. */
export function withAuthorization(input: FetchInput, init: RequestInit | undefined, jwt: string): RequestInit {
	const headers = headersOf(input, init);
	if (!headers.has('authorization')) headers.set('authorization', 'Bearer ' + jwt);
	return Object.assign({}, init, { headers: headers });
}

/** True when the app set its own Authorization header, which the session token never replaces. */
export function setsOwnAuthorization(input: FetchInput, init: RequestInit | undefined): boolean {
	return headersOf(input, init).has('authorization');
}

/**
 * A copy of the input for a second attempt, or null when the request can't be sent twice: a stream body is read
 * once, and a Request whose body was already read can't be cloned.
 */
export function replayable(input: FetchInput, init: RequestInit | undefined): Replay | null {
	const body = init ? init.body : undefined;
	if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return null;
	if (!(input instanceof Request)) return { input: input };
	try {
		return { input: input.clone() };
	} catch {
		return null;
	}
}
