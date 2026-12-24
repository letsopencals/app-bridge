'use client';

import type { HostContext } from '../protocol/types';
import { useBridge } from './bridge-context';

/** The store, locale, timezone, currency and theme the dashboard sent; null until it arrives or outside a frame. */
export function useHostContext(): HostContext | null {
	return useBridge().context;
}
