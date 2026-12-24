import { frameHeaders } from '@opencals/app-bridge/server';
import { NextResponse, type NextRequest } from 'next/server.js';
import { OpencalsConfigError } from '../app/errors';
import type { OpencalsProxy } from '../app/types';
import { consoleLogger } from '../internal/default-logger';
import { describeError } from '../internal/describe-error';
import { ID_TOKEN_HEADER } from '../internal/id-token-header';
import { HANDED_LOCALE_HEADER, LOCALE_HEADER, wellFormedLocale } from '../internal/locale';
import type { OpencalsProxyOptions } from './types';

/** Methods of a document load; `id_token` and `locale` arrive only on the dashboard's first GET of a page. */
const DOCUMENT_METHODS = new Set(['GET', 'HEAD']);

/**
 * The app's `proxy.ts` handler. It adds the frame headers to every response (`frame-ancestors` the dashboard only,
 * `Referrer-Policy: no-referrer`), and on a GET with `id_token` in the query hands that token to `authenticate()` in
 * an internal request header. It hands the member's language on the same way: the first load's `locale` query value,
 * else the `x-opencals-locale` header the head script adds to the app's own requests. It sets both headers on every
 * request, to the empty string without a value, so an incoming copy never reaches the page. The query string is left
 * as it is: the head script removes the token from the address bar.
 *
 * Without the dashboard origin (a missing or invalid setting) no response may be framed safely, so every request
 * answers 500 with the variable to set, and the setting is read again on the next request.
 *
 * It never authenticates. Next strips the flight headers of client navigations before the proxy runs, so a check here
 * can't tell page loads from RSC requests; the session token is verified where data is read.
 */
export function createOpencalsProxy(options: OpencalsProxyOptions): OpencalsProxy {
	let headers: [string, string][] | null = null;
	const responseHeaders = (): [string, string][] => {
		const origin =
			typeof options.dashboardOrigin === 'function' ? options.dashboardOrigin() : options.dashboardOrigin;
		headers ??= Object.entries(frameHeaders(origin));
		return headers;
	};

	const log = options.log ?? consoleLogger;

	return function proxy(request: NextRequest): NextResponse {
		let frame: [string, string][];

		try {
			frame = responseHeaders();
		} catch (error) {
			if (!(error instanceof OpencalsConfigError)) {
				throw error;
			}

			log('error', 'proxy_failed', describeError(error));
			return misconfigured(error);
		}
		const requestHeaders = new Headers(request.headers);
		const isDocument = DOCUMENT_METHODS.has(request.method);
		const idToken = isDocument ? request.nextUrl.searchParams.get('id_token') : null;
		const locale =
			(isDocument ? request.nextUrl.searchParams.get('locale') : null) ?? request.headers.get(LOCALE_HEADER);
		// Always set, never deleted: OpenNext lays the proxy's request headers over the incoming ones, so a deleted
		// header would keep a client's copy. Empty means none.
		requestHeaders.set(ID_TOKEN_HEADER, idToken ?? '');
		requestHeaders.set(HANDED_LOCALE_HEADER, wellFormedLocale(locale) ?? '');

		const response = NextResponse.next({ request: { headers: requestHeaders } });

		for (const [name, value] of frame) {
			response.headers.set(name, value);
		}

		return response;
	};
}

/** The answer while the app's configuration can't give the dashboard origin: plain text naming what to set. */
function misconfigured(error: OpencalsConfigError): NextResponse {
	const body = error.variable ? `This app is not configured: set ${error.variable}.` : 'This app is not configured.';

	return new NextResponse(body, {
		status: 500,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
	});
}
