'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { ConfirmPayload } from '../protocol/types';
import { useBridge, type PendingConfirm } from './bridge-context';
import type { ConfirmFunction } from './types';

/**
 * Asks the member to confirm in a dashboard dialog. Resolves false outside a frame, when the calling component
 * unmounts before the answer, and when no answer comes within 5 minutes.
 */
export function useConfirm(): ConfirmFunction {
	const { confirm } = useBridge();
	const open = useRef(new Set<PendingConfirm>());

	useEffect(() => {
		const pending = open.current;
		return () => {
			for (const request of [...pending]) request.cancel();
		};
	}, []);

	return useCallback(
		(payload: ConfirmPayload) => {
			const request = confirm(payload);
			open.current.add(request);
			const forget = () => void open.current.delete(request);
			request.answer.then(forget, forget);
			return request.answer;
		},
		[confirm],
	);
}
