'use client';

import { useRouter } from 'next/navigation.js';
import { useEffect, type ReactElement } from 'react';
import { useInExtensionFrame } from '../internal/use-in-extension-frame';
import { OpencalsOpenInApp } from './opencals-open-in-app';
import type { OpencalsSessionRefreshProps } from './types';

const OUTSIDE_THE_DASHBOARD = 'Open this app from your Opencals dashboard.';

/**
 * Render it when `authenticate.optional()` found no session: a document that arrived without a usable token (a
 * reload, after the head script removed it from the address bar) asks the server again with `router.refresh()`,
 * which goes through the head script's fetch and carries a fresh token. Outside the dashboard there is no token to
 * get, so it only shows its children.
 *
 * In an extension frame it never refreshes: the dashboard would send another extension token, which a full page
 * refuses again, so it shows `<OpencalsOpenInApp/>` instead.
 */
export function OpencalsSessionRefresh({
	children = OUTSIDE_THE_DASHBOARD,
}: OpencalsSessionRefreshProps): ReactElement {
	const router = useRouter();
	const inExtension = useInExtensionFrame();

	useEffect(() => {
		if (inExtension === false && window.__opencalsBridge && window.parent !== window) {
			router.refresh();
		}
	}, [inExtension, router]);

	return inExtension ? <OpencalsOpenInApp /> : <>{children}</>;
}
