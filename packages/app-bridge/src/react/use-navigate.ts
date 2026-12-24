'use client';

import { useCallback } from 'react';
import { useBridge } from './bridge-context';
import type { NavigateFunction } from './types';

/** Tells the dashboard the app moved to `path` (absolute within the app) so its address bar and history follow. */
export function useNavigate(): NavigateFunction {
	const { send } = useBridge();
	return useCallback<NavigateFunction>((path, options) => send('navigate', options?.replace ? { path, replace: true } : { path }), [send]);
}
