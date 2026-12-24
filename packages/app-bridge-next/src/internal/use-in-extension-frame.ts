'use client';

import { useSyncExternalStore } from 'react';
import { isExtensionFrame } from './extension-frame';

const NEVER_CHANGES = () => () => undefined;

/**
 * Whether this page runs in an extension frame: null while hydrating (the server can't know), then true or false. The
 * answer is fixed for the page's life, so nothing subscribes.
 */
export function useInExtensionFrame(): boolean | null {
	return useSyncExternalStore<boolean | null>(NEVER_CHANGES, isExtensionFrame, () => null);
}
