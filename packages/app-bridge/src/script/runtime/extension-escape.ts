import { BRIDGE_SOURCE, BRIDGE_VERSION } from '../../protocol/constants';

/** True for a `context` message whose extension is an action, the only kind shown in a dialog. */
function isActionContext(data: any): boolean {
	const isBridge = data && data.source === BRIDGE_SOURCE && data.v === BRIDGE_VERSION;
	const extension = isBridge && data.type === 'context' && data.payload ? data.payload.extension : null;
	return !!extension && typeof extension.target === 'string' && /\.action$/.test(extension.target);
}

/** The keyCode of a key event that belongs to an IME composition, the one that ends it included. */
const IME_KEY_CODE = 229;

/**
 * True while the app shows a modal of its own: a native `<dialog>` opened with `showModal()`, or focus inside an
 * `aria-modal="true"` element other than the page itself. Esc is that modal's to close, not the dashboard's dialog.
 */
function appModalOpen(): boolean {
	try {
		if (document.querySelector('dialog:modal')) return true;
	} catch {
		// A browser without `:modal`: only the focus check below applies.
	}
	const focused = document.activeElement as Element | null;
	const modal = focused && typeof focused.closest === 'function' ? focused.closest('[aria-modal="true"]') : null;
	return !!modal && modal !== document.documentElement && modal !== document.body;
}

/** An Esc this frame should turn into `close`: not handled by the app, not part of an IME composition. */
function closesDialog(event: KeyboardEvent): boolean {
	if (event.key !== 'Escape' || event.defaultPrevented) return false;
	if (event.isComposing || event.keyCode === IME_KEY_CODE) return false;
	return !appModalOpen();
}

/**
 * Closes an action's dialog on Esc while focus is inside the frame. Keys pressed in a cross-origin frame never reach
 * the dashboard's document, so its dialog can't see them; the frame sends the same `close` its app would. It waits
 * for the dashboard's `context` to say this frame is an action, so a block or a full page never sends it. A key the
 * app already handled (a popover it closed, an IME composition) or one meant for the app's own open modal is left
 * alone.
 */
export function installExtensionEscape(dashboardOrigin: string): void {
	let isAction = false;

	window.addEventListener('message', (event: MessageEvent) => {
		const fromDashboard = event.source === window.parent && event.origin === dashboardOrigin;
		if (fromDashboard && isActionContext(event.data)) isAction = true;
	});

	window.addEventListener('keydown', (event: KeyboardEvent) => {
		if (!isAction || !closesDialog(event)) return;
		const message = { source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'close', payload: {} };
		window.parent.postMessage(message, dashboardOrigin);
	});
}
