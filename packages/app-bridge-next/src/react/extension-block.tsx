'use client';

import { useExtensionHidden } from '@opencals/app-bridge/react';
import type { CSSProperties, ReactElement } from 'react';
import type { ExtensionBlockProps } from './types';

/*
 * Padding, not margin: the dashboard sizes the frame to this element's box, which leaves margins out. `flow-root`
 * keeps the children's margins inside it. The dashboard's card pads the frame 12px, so 4px more lines the content up
 * with the card's heading, and leaves room for focus rings and button shadows, which the frame would clip. No
 * background: the block sits on the dashboard's card.
 */
const BLOCK_STYLE: CSSProperties = { display: 'flow-root', padding: '4px' };

/**
 * The content of a dashboard block. The dashboard draws the card and its heading (the app's logo and the
 * extension's title) and sizes the frame to this element. While `hidden` is true the dashboard shows nothing for the
 * block, and the frame stays loaded, so the block can show itself again. `summary` is kept for compatibility only.
 */
export function ExtensionBlock({ hidden = false, summary, className, children }: ExtensionBlockProps): ReactElement {
	useExtensionHidden(hidden, summary);

	return (
		<div data-opencals-extension="" className={className} style={BLOCK_STYLE}>
			{children}
		</div>
	);
}
