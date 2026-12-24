'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { callWithFreshToken } from '../internal/call-with-fresh-token';
import { ConsentPopups } from '../internal/consent-popups';
import { followConsent } from '../internal/consent-recheck';
import type { OAuthPopupControls, OAuthPopupFlow, OAuthPopupPhase, UseOAuthPopupOptions } from './types';

/**
 * A provider's consent in a popup, with `createOAuthPopup` on the server. The popup is opened blank in the click
 * itself (browsers block one opened after an await), handed the flow's one-time secret in `window.name` while it is
 * still this frame's own blank page, then sent to the flow's first page; that page goes on to the provider only with
 * the secret, so a consent link sent to someone else leads nowhere. The outcome comes from polling the server with
 * the flow's `state`, never from `window.opener`. When the popup reads closed, the hook asks the server once more
 * after a short grace and, with no outcome yet, goes back to idle with `notice: 'popup_closed'`; the server's
 * answer always wins over `popup.closed`. It then keeps asking every few seconds while the flow can still finish,
 * because a provider page with an enforcing `Cross-Origin-Opener-Policy` makes an open popup read closed: a sign-in
 * finished there still shows as connected (or failed).
 *
 * Only the latest click's flow counts: a new click starts a new flow and the earlier wait stops.
 */
export function useOAuthPopup({
	start: startAction,
	statusPath,
	onConnected,
}: UseOAuthPopupOptions): OAuthPopupControls {
	const [status, setStatus] = useState<OAuthPopupPhase>({ phase: 'idle' });
	/** The current flow's number; 0 once the page unmounts, which stops every poll. */
	const current = useRef(0);
	const popups = useRef<ConsentPopups | null>(null);
	popups.current ??= new ConsentPopups((url, target, features) => window.open(url, target, features));

	useEffect(
		() => () => {
			current.current = 0;
		},
		[],
	);

	const awaitOutcome = useCallback(
		async (flowState: string, flow: number) => {
			await followConsent(
				{
					state: flowState,
					statusPath,
					fetch: (input, init) => window.fetch(input, init),
					sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
					now: Date.now,
					isCurrent: () => current.current === flow,
					// The current popup, so one reopened after the browser blocked it is watched too.
					isPopupClosed: () => popups.current?.isClosed() ?? false,
				},
				(phase) => {
					setStatus(phase);

					if (phase.phase === 'connected') {
						onConnected();
					}
				},
			);
		},
		[onConnected, statusPath],
	);

	const start = useCallback(async () => {
		const flow = ++current.current;
		const popup = popups.current?.open() ?? null;
		setStatus({ phase: 'waiting' });

		const started = await callWithFreshToken(startAction).catch(() => 'start_failed' as const);

		if (current.current !== flow) {
			return;
		}

		// The action failed (the server asked to slow down, a network error), no fresh session token came, or the
		// app refused to start.
		if (started === 'start_failed' || !started.ok) {
			popups.current?.close(popup);
			setStatus({ phase: 'failed', reason: started === 'start_failed' ? 'start_failed' : started.error });
			return;
		}

		const popupFlow = { url: started.url, secret: started.secret };

		if (popup) {
			sendPopup(popup, popupFlow);
		} else {
			setStatus({ phase: 'blocked', flow: popupFlow });
		}

		await awaitOutcome(started.state, flow);
	}, [awaitOutcome, startAction]);

	/** For a blocked popup: opens it from the member's next click, with the same flow. */
	const reopen = useCallback((popupFlow: OAuthPopupFlow) => {
		const popup = popups.current?.open() ?? null;

		if (popup) {
			sendPopup(popup, popupFlow);
			setStatus({ phase: 'waiting' });
		}
	}, []);

	return { status, start, reopen };
}

/** Hands the popup (still this frame's blank page) the secret in its name, then sends it to the flow's page. */
function sendPopup(popup: Window, popupFlow: OAuthPopupFlow): void {
	popup.name = popupFlow.secret;
	popup.location.href = new URL(popupFlow.url, window.location.origin).toString();
}
