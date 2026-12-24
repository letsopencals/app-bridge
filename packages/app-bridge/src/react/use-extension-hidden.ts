'use client';

import { useEffect } from 'react';

/**
 * While `hidden` is true, the dashboard shows nothing of this block (no card, no heading, no space on the page), and
 * the frame stays loaded. `summary` is kept for compatibility; the dashboard doesn't show it. The head script sends it with every size report, so the state holds across resizes;
 * unmounting shows the block again. Does nothing outside an extension frame.
 */
export function useExtensionHidden(hidden: boolean, summary?: string): void {
	useEffect(() => {
		const extension = typeof window === 'undefined' ? undefined : window.__opencalsBridge?.extension;
		if (!extension) return;
		extension.setHidden(hidden, summary);
		return () => extension.setHidden(false);
	}, [hidden, summary]);
}
