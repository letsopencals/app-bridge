'use client';

import type { CSSProperties, ReactElement } from 'react';
import { sendOpenApp } from '../internal/extension-frame';
import { useReloadWhenMissing } from '../internal/use-reload-when-missing';
import { useInExtensionFrame } from '../internal/use-in-extension-frame';
import type { OpencalsOpenInAppProps } from './types';

const DEFAULT_MESSAGE = "This can't be shown here right now.";
const DEFAULT_LABEL = 'Open in app';
/* 4px inside the card's own 12px, as `ExtensionBlock`: room for the button's focus ring, which the frame would clip. */
const STATE_STYLE: CSSProperties = { display: 'flow-root', padding: '4px' };
const BUTTON_STYLE: CSSProperties = { marginTop: 8, font: 'inherit', cursor: 'pointer' };

/**
 * What an extension shows when it has no session: a message and a button that opens the app's full page in the
 * dashboard. A refused token stays refused, since the dashboard would mint the same kind again, so the state never
 * refreshes for it. With `reason="missing"` (the frame was reloaded on its own, without the token its first load
 * carried) it asks the dashboard for a token once and reloads the document with it. Outside an extension frame it
 * shows the message alone.
 */
export function OpencalsOpenInApp({
	children = DEFAULT_MESSAGE,
	label = DEFAULT_LABEL,
	path,
	className,
	reason,
}: OpencalsOpenInAppProps): ReactElement {
	const inExtension = useInExtensionFrame();

	useReloadWhenMissing(inExtension, reason);

	return (
		<div data-opencals-extension="" className={className} style={STATE_STYLE}>
			<p style={{ margin: 0 }}>{children}</p>
			{inExtension ? (
				<button type="button" style={BUTTON_STYLE} onClick={() => sendOpenApp(path)}>
					{label}
				</button>
			) : null}
		</div>
	);
}
