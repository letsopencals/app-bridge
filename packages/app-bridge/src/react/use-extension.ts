'use client';

import { useMemo } from 'react';
import { useBridge } from './bridge-context';
import type { ExtensionApi } from './types';

/**
 * The extension this frame shows, from the dashboard's context: null on a full page, outside the dashboard, and
 * until the context arrives.
 */
export function useExtension(): ExtensionApi | null {
	const { context, send } = useBridge();
	const extension = context?.extension;
	const target = extension?.target;
	const handle = extension?.handle;
	const resourceId = extension?.resourceId;

	return useMemo<ExtensionApi | null>(() => {
		if (!target || !handle || !resourceId) return null;
		return {
			target,
			handle,
			resourceId,
			close: (options) => send('close', options?.refresh === true ? { refresh: true } : {}),
			openApp: (path) => send('open-app', path === undefined ? {} : { path }),
		};
	}, [target, handle, resourceId, send]);
}
