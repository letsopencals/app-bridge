'use client';

import { useEffect } from 'react';
import type { ExtensionRefusal } from '../app/types';
import { reloadWithFreshToken } from './extension-frame';

/**
 * In an extension frame whose document came without a token (`reason` `missing`), asks the dashboard for one and
 * reloads with it, once per document. A refused token, a full page and the server render do nothing.
 */
export function useReloadWhenMissing(inExtension: boolean | null, reason: ExtensionRefusal | undefined): void {
	useEffect(() => {
		if (inExtension && reason === 'missing') {
			void reloadWithFreshToken();
		}
	}, [inExtension, reason]);
}
