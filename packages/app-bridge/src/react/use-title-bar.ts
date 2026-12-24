'use client';

import { useEffect, useRef } from 'react';
import type { TitleBarPayload } from '../protocol/types';
import { useBridge } from './bridge-context';
import type { TitleBarActionHandler } from './types';

/**
 * Sets the dashboard title bar while mounted and clears it on unmount or when `bar` becomes null; `onAction` gets
 * the id of a clicked primary or secondary action.
 */
export function useTitleBar(bar: TitleBarPayload | null, onAction?: TitleBarActionHandler): void {
	const { send, onTitleBarAction } = useBridge();
	const onActionRef = useRef(onAction);
	onActionRef.current = onAction;
	const shown = useRef(false);
	const serialised = JSON.stringify(bar);

	useEffect(() => onTitleBarAction((id) => onActionRef.current?.(id)), [onTitleBarAction]);
	useEffect(() => {
		const parsed = JSON.parse(serialised) as TitleBarPayload | null;
		if (parsed) {
			send('title-bar', parsed);
			shown.current = true;
		} else if (shown.current) {
			send('title-bar');
			shown.current = false;
		}
	}, [send, serialised]);
	useEffect(
		() => () => {
			if (!shown.current) return;
			// A title-bar message without a payload clears the bar.
			send('title-bar');
			shown.current = false;
		},
		[send],
	);
}
