import { BRIDGE_SOURCE, BRIDGE_VERSION } from '@opencals/app-bridge/protocol';
import type {} from '@opencals/app-bridge/script';

/**
 * True in a frame the dashboard opened as an extension (a block or an action's dialog): the head script found `ext=1`
 * in the first load's URL. False on a full page, outside the dashboard and on the server.
 */
export function isExtensionFrame(): boolean {
	return typeof window !== 'undefined' && window.parent !== window && !!window.__opencalsBridge?.extension;
}

/**
 * Asks the dashboard to open the app's full page at `path` (absolute, within the app), or its home. Sent straight to
 * the dashboard window, so it works without a host context: a frame whose token was refused may never get one.
 */
export function sendOpenApp(path?: string): void {
	const bridge = typeof window === 'undefined' ? undefined : window.__opencalsBridge;

	if (!bridge || window.parent === window) {
		return;
	}

	const message = { source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'open-app', payload: path ? { path } : {} };
	window.parent.postMessage(message, bridge.dashboardOrigin);
}

/** Set once a document has asked for a token to reload with, so it never asks twice. */
let reloadAsked = false;

/** How long a frame path waits after one reload for a token before another document of it may try again. */
const RELOAD_PAUSE_MS = 30_000;
const RELOAD_KEY_PREFIX = 'opencals:extension-reload:';

/**
 * Records a reload for the frame's path in `sessionStorage`, across documents: something between the reload and the
 * server that drops the query (a redirect, a proxy) would otherwise make every new document try again, each spending
 * a token mint. False, so no reload, when a document of this path tried within the pause, or storage is unusable.
 */
function recordReload(path: string): boolean {
	try {
		const key = RELOAD_KEY_PREFIX + path;
		const last = Number(window.sessionStorage.getItem(key));

		if (last && Date.now() - last < RELOAD_PAUSE_MS) {
			return false;
		}

		window.sessionStorage.setItem(key, String(Date.now()));
		return true;
	} catch {
		return false;
	}
}

/**
 * Asks the dashboard for a session token, as the head script does when one runs out, then loads the document again
 * with it the way the dashboard's first load carries it (`id_token` in the query, `ext=1` kept). Once per document,
 * and once per frame path within 30 s across documents: the reloaded document has a token, so a refusal there is
 * final. Does nothing outside an extension frame, and stays
 * put when the dashboard sends none.
 */
export async function reloadWithFreshToken(load: (url: string) => void = (url) => window.location.replace(url)) {
	const bridge = typeof window === 'undefined' ? undefined : window.__opencalsBridge;

	if (reloadAsked || !bridge || !isExtensionFrame()) {
		return;
	}

	reloadAsked = true;

	if (!recordReload(new URL(window.location.href).pathname)) {
		return;
	}

	try {
		const token = await bridge.refreshToken();
		const url = new URL(window.location.href);
		url.searchParams.set('id_token', token);
		url.searchParams.set('ext', '1');
		load(url.toString());
	} catch {
		// No token came: the state stays as it is.
	}
}
