'use client';

import { AppBridgeProvider } from '@opencals/app-bridge/react';
import { useRouter } from 'next/navigation.js';
import { useCallback, type ReactElement } from 'react';
import { DarkClass, FullPageOnly, NavMenu, RouteMirror } from '../internal/host-sync';
import type { OpencalsProviderProps } from './types';

/**
 * Connects the app to the dashboard around it: the host context and theme, the dashboard's back and forward
 * buttons moving the app's router, the app's own route changes moving the dashboard's address bar, the app's
 * sidebar links (`navMenu`) and the `dark` class. Wrap the app in it once, in the root layout. In an extension frame
 * it sends no route changes and no `navMenu`, so extension routes share the root layout with the full pages.
 */
export function OpencalsProvider({
	children,
	applyHostTheme,
	navMenu,
	darkClass = true,
}: OpencalsProviderProps): ReactElement {
	const router = useRouter();
	const navigate = useCallback(
		(path: string, replace: boolean) => (replace ? router.replace(path) : router.push(path)),
		[router],
	);

	return (
		<AppBridgeProvider onNavigate={navigate} applyHostTheme={applyHostTheme}>
			<FullPageOnly>
				<RouteMirror />
				{navMenu ? <NavMenu items={navMenu} /> : null}
			</FullPageOnly>
			{darkClass ? <DarkClass /> : null}
			{children}
		</AppBridgeProvider>
	);
}
