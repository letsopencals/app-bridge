'use client';

import { useEffect } from 'react';
import type { NavMenuItem } from '../protocol/types';
import { useBridge } from './bridge-context';

/** Sets the app's links under its entry in the dashboard sidebar; paths are within the app. */
export function useNavMenu(items: NavMenuItem[]): void {
	const { send } = useBridge();
	const serialised = JSON.stringify(items);
	useEffect(() => send('nav-menu', { items: JSON.parse(serialised) as NavMenuItem[] }), [send, serialised]);
}
