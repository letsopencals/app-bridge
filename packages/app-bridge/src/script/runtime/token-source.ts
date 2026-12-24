import { BRIDGE_SOURCE, BRIDGE_VERSION } from '../../protocol/constants';
import { localExpiryOf } from './token-expiry';

/** A token is renewed when it has less than this left. */
const REFRESH_MARGIN_MS = 10000;
/** How long a token request waits for the dashboard's reply. */
const REPLY_TIMEOUT_MS = 10000;

/** A token request waiting for the dashboard's reply. */
interface PendingRequest {
	resolve(jwt: string): void;
	reject(error: Error): void;
}

/** The page's session token, kept in memory and renewed by asking the dashboard. */
export interface TokenSource {
	/** Keeps `jwt` as the current token. */
	keep(jwt: string): void;
	/** The current token, or a new one when it is missing or has less than 10 s left by `localExpiryOf`. */
	getToken(): Promise<string>;
	/** A new token from the dashboard; concurrent callers share one request. */
	requestToken(): Promise<string>;
	/** Settles the token request a `session-token` reply answers; ignores every other message. */
	receive(event: MessageEvent): void;
}

/**
 * A token source that asks `window.parent` at `dashboardOrigin` for tokens, and accepts replies only from that
 * window and origin. Outside a frame (`framed` false) every request fails.
 */
export function createTokenSource(dashboardOrigin: string, framed: boolean): TokenSource {
	let token: string | null = null;
	let expiresAtMs = 0;
	const pending: Record<string, PendingRequest | undefined> = Object.create(null);
	let inflight: Promise<string> | null = null;
	let seq = 0;

	function keep(jwt: string): void {
		token = jwt;
		expiresAtMs = localExpiryOf(jwt);
	}

	function receive(event: MessageEvent): void {
		if (event.source !== window.parent || event.origin !== dashboardOrigin) return;
		const data = event.data;
		const isReply = data && data.source === BRIDGE_SOURCE && data.v === BRIDGE_VERSION && data.type === 'session-token';
		if (!isReply || typeof data.id !== 'string') return;

		const request = pending[data.id];
		if (!request) return;
		delete pending[data.id];

		const payload = data.payload;
		if (payload && typeof payload.token === 'string' && payload.token) {
			keep(payload.token);
			request.resolve(payload.token);
		} else {
			request.reject(new Error('The dashboard did not send a session token'));
		}
	}

	/** Posts one `session-token` request and settles with its reply, or fails after the reply timeout. */
	function ask(resolve: (jwt: string) => void, reject: (error: Error) => void): void {
		const id = 'st-' + ++seq + '-' + Math.random().toString(36).slice(2);
		const timer = setTimeout(() => {
			delete pending[id];
			reject(new Error('Timed out waiting for a session token'));
		}, REPLY_TIMEOUT_MS);
		pending[id] = {
			resolve: (jwt) => {
				clearTimeout(timer);
				resolve(jwt);
			},
			reject: (error) => {
				clearTimeout(timer);
				reject(error);
			},
		};
		const message = { source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'session-token', id: id };
		window.parent.postMessage(message, dashboardOrigin);
	}

	function requestToken(): Promise<string> {
		if (inflight) return inflight;
		if (!framed) return Promise.reject(new Error('Not inside the Opencals dashboard'));

		const request = new Promise<string>(ask);
		inflight = request;
		const done = () => {
			inflight = null;
		};
		request.then(done, done);
		return request;
	}

	function getToken(): Promise<string> {
		if (token && expiresAtMs - Date.now() > REFRESH_MARGIN_MS) return Promise.resolve(token);
		return requestToken();
	}

	return { keep, getToken, requestToken, receive };
}
