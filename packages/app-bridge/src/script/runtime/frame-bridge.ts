import type { OpencalsBridge } from '../types';
import { createBridgeFetch } from './bridge-fetch';
import { installExtensionEscape } from './extension-escape';
import { installExtensionSizing, isExtensionLoad } from './extension-sizing';
import { createTokenSource, type TokenSource } from './token-source';

/** Keeps the first load's `id_token` in memory and removes it from the address bar, keeping history state. */
function takeTokenFromAddress(tokens: TokenSource): void {
	try {
		const url = new URL(window.location.href);
		const initial = url.searchParams.get('id_token');
		if (initial === null) return;
		url.searchParams.delete('id_token');
		window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
		if (initial) tokens.keep(initial);
	} catch {
		// An unreadable address leaves the page without a first token; the first fetch asks the dashboard for one.
	}
}

/**
 * Installs the bridge in this page once: keeps the session token from the URL and removes it from the address bar,
 * patches `window.fetch` to send the token to the app's own origin, and sets the frozen `window.__opencalsBridge`.
 * In a frame opened with `ext=1` it also reports the content's size to the dashboard.
 * Messages go only to `window.parent` at `dashboardOrigin`, and only replies from that window and origin count.
 */
export function installFrameBridge(dashboardOrigin: string): void {
	if (window.__opencalsBridge) return;

	const framed = window.parent !== window;
	// Read before the address changes; `ext` stays in it so a reload of the frame alone is still an extension.
	const extension = framed && isExtensionLoad() ? installExtensionSizing(dashboardOrigin) : undefined;
	if (extension) installExtensionEscape(dashboardOrigin);
	const tokens = createTokenSource(dashboardOrigin, framed);
	takeTokenFromAddress(tokens);
	window.addEventListener('message', tokens.receive);

	const bridgeFetch = createBridgeFetch(window.fetch, tokens);
	window.fetch = bridgeFetch;

	const fullPage = { dashboardOrigin, getToken: tokens.getToken, refreshToken: tokens.requestToken, fetch: bridgeFetch };
	// A full page's bridge keeps exactly the keys it always had.
	const bridge: OpencalsBridge = Object.freeze(extension ? Object.assign(fullPage, { extension }) : fullPage);
	Object.defineProperty(window, '__opencalsBridge', { value: bridge, writable: false, configurable: false });
}
