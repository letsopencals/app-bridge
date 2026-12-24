'use client';

import { useHostContext, useNavigate, useNavMenu } from '@opencals/app-bridge/react';
import type { NavMenuItem } from '@opencals/app-bridge/protocol';
import { usePathname } from 'next/navigation.js';
import { useEffect, type ReactNode } from 'react';
import { useInExtensionFrame } from './use-in-extension-frame';

/**
 * Renders `children` only once the page is known to be a full page. An extension frame (a block or an action's
 * dialog) has no address bar or sidebar entry of its own, so it sends neither route changes nor links.
 */
export function FullPageOnly({ children }: { children: ReactNode }): ReactNode {
	return useInExtensionFrame() === false ? children : null;
}

/**
 * Reports each of the app's own route changes to the dashboard, so its address bar follows. A replace, not a push:
 * the dashboard's history entry is the app, and the host ignores a report of the path it already shows (such as a
 * move it just asked for), so the two never bounce. The query string goes along as it is when the path changes.
 */
export function RouteMirror(): null {
	const pathname = usePathname();
	const navigate = useNavigate();

	useEffect(() => {
		navigate(`${pathname}${window.location.search}`, { replace: true });
	}, [navigate, pathname]);

	return null;
}

/** The app's links under its entry in the dashboard sidebar. */
export function NavMenu({ items }: { items: NavMenuItem[] }): null {
	useNavMenu(items);

	return null;
}

/**
 * The `dark` class on `<html>` while the dashboard is dark, so Tailwind's `dark:` styles (`@opencals/ui`'s among them)
 * follow the dashboard; removed when it turns light or the provider unmounts.
 */
export function DarkClass(): null {
	const colorScheme = useHostContext()?.colorScheme;

	useEffect(() => {
		if (!colorScheme) {
			return;
		}

		const root = document.documentElement;
		root.classList.toggle('dark', colorScheme === 'dark');

		return () => root.classList.remove('dark');
	}, [colorScheme]);

	return null;
}
