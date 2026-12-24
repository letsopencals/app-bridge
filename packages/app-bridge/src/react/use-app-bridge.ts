'use client';

import { useMemo } from 'react';
import { useBridge } from './bridge-context';
import type { AppBridgeApi } from './types';

/** Lower-level calls: dashboard redirects, opening URLs and the loading indicator. */
export function useAppBridge(): AppBridgeApi {
	const { connected, send } = useBridge();
	return useMemo<AppBridgeApi>(
		() => ({
			connected,
			redirect: (to) => send('redirect', { to }),
			open: (url, target = '_blank') => send('open', { url, target }),
			setLoading: (on) => send('loading', { on }),
		}),
		[connected, send],
	);
}
