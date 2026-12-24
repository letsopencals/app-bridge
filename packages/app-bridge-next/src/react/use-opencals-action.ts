'use client';

import { useCallback } from 'react';
import { callWithFreshToken } from '../internal/call-with-fresh-token';

/**
 * Calls a server action made by `opencals.action`. When the server refused the session token (it expired in flight)
 * it gets a fresh one from the dashboard and calls once more; a second refusal is answered as
 * `{ ok: false, error: 'unauthorized' }`. When no fresh token can be had (the page is not inside the dashboard, or
 * the dashboard didn't answer), the call rejects with the head script's error.
 *
 * @example
 * ```tsx
 * const save = useOpencalsAction(saveSettings);
 * const result = await save({ calendarId });
 * ```
 */
export function useOpencalsAction<A extends unknown[], R>(
	action: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
	return useCallback((...args: A) => callWithFreshToken(() => action(...args)), [action]);
}
