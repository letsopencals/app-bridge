'use client';

import { createContext, useContext } from 'react';
import type { AppToHostPayloads, ConfirmPayload, ExtensionToHostPayloads, HostContext } from '../protocol/types';
import type { TitleBarActionHandler } from './types';

/**
 * Every payload an app may send, full page or extension; the host's allow-list decides which it accepts.
 *
 * @internal
 */
export type SendablePayloads = AppToHostPayloads & ExtensionToHostPayloads;

/**
 * Every message type an app sends through the provider. Session tokens and `resize` go through the head script
 * instead.
 *
 * @internal
 */
export type Sendable = Exclude<keyof SendablePayloads, 'session-token' | 'resize'>;

/**
 * A confirm dialog in flight: its answer, and `cancel` to settle it with false (no answer will come).
 *
 * @internal
 */
export interface PendingConfirm {
	answer: Promise<boolean>;
	cancel(): void;
}

/**
 * What the provider hands its hooks.
 *
 * @internal
 */
export interface Bridge {
	/** True inside the dashboard frame with the head script loaded; every call is a no-op otherwise. */
	connected: boolean;
	context: HostContext | null;
	send<T extends Sendable>(type: T, payload?: SendablePayloads[T], id?: string): void;
	confirm(payload: ConfirmPayload): PendingConfirm;
	onTitleBarAction(handler: TitleBarActionHandler): () => void;
}

/** @internal */
export const BridgeContext = createContext<Bridge | null>(null);

/** @internal */
export function useBridge(): Bridge {
	const bridge = useContext(BridgeContext);
	if (!bridge) throw new Error('Opencals app-bridge hooks need an <AppBridgeProvider> above them');
	return bridge;
}
