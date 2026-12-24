'use client';

import { useCallback } from 'react';
import { useBridge } from './bridge-context';
import type { ToastFunction } from './types';

/** Shows a dashboard toast. */
export function useToast(): ToastFunction {
	const { send } = useBridge();
	return useCallback<ToastFunction>((message, kind) => send('toast', kind ? { message, kind } : { message }), [send]);
}
