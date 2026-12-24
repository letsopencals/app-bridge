'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { BRIDGE_SOURCE, BRIDGE_VERSION } from '../protocol/constants';
import { parseHostToApp } from '../protocol/parse-host-message';
import type { ConfirmPayload, HostContext } from '../protocol/types';
import type {} from '../script/types';
import { BridgeContext, type Bridge, type PendingConfirm } from './bridge-context';
import { applyTheme } from './theme';
import type { AppBridgeProviderProps, TitleBarActionHandler } from './types';

/**
 * A confirm the member never answers (closed tab, lost message) settles as false after this long.
 *
 * @internal
 */
export const CONFIRM_TIMEOUT_MS = 5 * 60 * 1000;

function newId(): string {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** The host origin the head script was built with, or null outside a dashboard frame. */
function hostOrigin(): string | null {
	if (typeof window === 'undefined' || window.parent === window) return null;
	return window.__opencalsBridge?.dashboardOrigin ?? null;
}

/**
 * Connects the app to the dashboard: sends `ready`, receives the host context, and carries the hooks' messages.
 * Talks only to `window.parent` at the origin baked into the head script (`bridgeHeadScript`), and accepts only
 * messages from that window and origin. Outside the dashboard frame it renders its children and does nothing.
 */
export function AppBridgeProvider({ children, onNavigate, applyHostTheme = true }: AppBridgeProviderProps): ReactElement {
	const [origin, setOrigin] = useState<string | null>(null);
	const [context, setContext] = useState<HostContext | null>(null);
	const onNavigateRef = useRef(onNavigate);
	onNavigateRef.current = onNavigate;
	/** Confirms in flight by id: `answer` settles with the host's reply, `cancel` settles false and closes the host dialog. */
	const confirms = useRef(new Map<string, { answer(confirmed: boolean): void; cancel(): void }>());
	const actionHandlers = useRef(new Set<TitleBarActionHandler>());
	const themeVariables = useRef<string[]>([]);

	useEffect(() => {
		const host = hostOrigin();
		if (!host) return;
		setOrigin(host);
		const onMessage = (event: MessageEvent) => {
			if (event.source !== window.parent || event.origin !== host) return;
			const message = parseHostToApp(event.data);
			if (!message) return;
			// parseHostToApp only returns host messages whose payload it has validated.
			switch (message.type) {
				case 'context':
					setContext(message.payload!);
					if (applyHostTheme) themeVariables.current = applyTheme(message.payload!.theme, message.payload!.colorScheme, themeVariables.current);
					break;
				case 'navigate':
					onNavigateRef.current?.(message.payload!.path, message.payload!.replace === true);
					break;
				case 'title-bar-action':
					actionHandlers.current.forEach((handler) => handler(message.payload!.id));
					break;
				case 'confirm-result':
					confirms.current.get(message.id as string)?.answer(message.payload!.confirmed);
					break;
			}
		};
		window.addEventListener('message', onMessage);
		window.parent.postMessage({ source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'ready' }, host);
		return () => {
			window.removeEventListener('message', onMessage);
			applyTheme({}, undefined, themeVariables.current);
			themeVariables.current = [];
		};
	}, [applyHostTheme]);

	useEffect(() => {
		const pending = confirms.current;
		return () => {
			for (const request of [...pending.values()]) request.cancel();
		};
	}, []);

	const send = useCallback<Bridge['send']>(
		(type, payload, id) => {
			if (!origin) return;
			window.parent.postMessage({ source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type, id, payload }, origin);
		},
		[origin],
	);

	// Each confirm settles exactly once: with the member's answer, false after CONFIRM_TIMEOUT_MS, or false when
	// cancelled (the asking component or the provider unmounted). Settling drops its entry and its timer.
	const confirm = useCallback(
		(payload: ConfirmPayload): PendingConfirm => {
			if (!origin) return { answer: Promise.resolve(false), cancel: () => undefined };
			const id = newId();
			let settled = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			let resolveAnswer: (confirmed: boolean) => void = () => undefined;
			const answer = new Promise<boolean>((resolve) => (resolveAnswer = resolve));
			const settle = (confirmed: boolean, answered: boolean) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				confirms.current.delete(id);
				// Without the member's answer the dashboard dialog is still open: tell the host to close it.
				if (!answered) send('confirm-cancel', undefined, id);
				resolveAnswer(confirmed);
			};
			const cancel = () => settle(false, false);
			confirms.current.set(id, { answer: (confirmed) => settle(confirmed, true), cancel });
			timer = setTimeout(cancel, CONFIRM_TIMEOUT_MS);
			send('confirm', payload, id);
			return { answer, cancel };
		},
		[origin, send],
	);

	const onTitleBarAction = useCallback((handler: TitleBarActionHandler) => {
		actionHandlers.current.add(handler);
		return () => void actionHandlers.current.delete(handler);
	}, []);

	const bridge = useMemo<Bridge>(() => ({ connected: origin !== null, context, send, confirm, onTitleBarAction }), [origin, context, send, confirm, onTitleBarAction]);
	return <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>;
}
