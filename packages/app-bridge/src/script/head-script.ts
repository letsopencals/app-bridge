import { jsonForInlineScript } from '../internal/inline-json';
import { assertOrigin } from '../internal/origin';
import { FRAME_RUNTIME } from './frame-runtime.generated';
import type { HeadScriptOptions } from './types';

/**
 * The inline `<head>` script for every page an app serves into the dashboard. It must run before the app's own
 * scripts. It removes `id_token` from the address bar at once and keeps it in memory, adds
 * `Authorization: Bearer <token>` to same-origin fetches (including Next.js RSC and server-action requests), asks
 * the dashboard for a fresh token when the current one is within 10 s of expiry, retries a same-origin 401 once
 * with a fresh token when the request body can be sent again, and exposes `window.__opencalsBridge`. Throws a
 * `TypeError` when `dashboardOrigin` is not a bare https origin (http only for localhost).
 *
 * @example
 * ```tsx
 * <script dangerouslySetInnerHTML={{ __html: bridgeHeadScript({ dashboardOrigin: process.env.OPENCALS_DASHBOARD_URL! }) }} />
 * ```
 */
export function bridgeHeadScript(options: HeadScriptOptions): string {
	const origin = assertOrigin(options.dashboardOrigin);
	return `(function (DASHBOARD_ORIGIN) {${FRAME_RUNTIME}})(${jsonForInlineScript(origin)});`;
}
