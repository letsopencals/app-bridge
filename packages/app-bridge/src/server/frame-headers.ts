import { assertOrigin } from '../internal/origin';
import type { FrameHeaders } from './types';

/**
 * Response headers for every page an app serves into the dashboard frame. Throws a `TypeError` when
 * `dashboardOrigin` is not a bare https origin (http only for localhost).
 */
export function frameHeaders(dashboardOrigin: string): FrameHeaders {
	const origin = assertOrigin(dashboardOrigin);
	return {
		'Content-Security-Policy': `frame-ancestors ${origin}`,
		'Referrer-Policy': 'no-referrer',
	};
}
