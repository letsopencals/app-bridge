import { bridgeHeadScript } from '@opencals/app-bridge/script';
import { connection } from 'next/server.js';
import type { ReactElement } from 'react';
import { HANDED_LOCALE_HEADER } from '../internal/locale';
import { localeHeadScript } from '../internal/locale-script';
import { requestHeaders } from '../internal/read-session';
import type { OpencalsHeadProps } from './types';

/**
 * The frame's head scripts, as the first children of `<head>`: the first removes `id_token` from the address bar and
 * adds the session token to the app's own requests before any other script runs; the second adds the member's
 * language to them, so `opencals.locale()` knows it on every request after the first load, and keeps it for a reload
 * of the frame alone. A server component; it
 * renders per request, so the dashboard origin is read at runtime, never baked into a build.
 */
export async function OpencalsHead({ app }: OpencalsHeadProps): Promise<ReactElement> {
	await connection();
	const [locale, headers] = await Promise.all([app.locale(), requestHeaders()]);
	const handed = !!headers.get(HANDED_LOCALE_HEADER);

	return (
		<>
			<script
				dangerouslySetInnerHTML={{ __html: bridgeHeadScript({ dashboardOrigin: app.dashboardOrigin() }) }}
			/>
			<script dangerouslySetInnerHTML={{ __html: localeHeadScript(locale, handed) }} />
		</>
	);
}
