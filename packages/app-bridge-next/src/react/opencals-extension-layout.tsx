import type { CSSProperties, ReactElement } from 'react';
import type { OpencalsExtensionLayoutProps } from './types';

/** `flow-root` keeps the children's margins inside the element the dashboard measures. */
const LAYOUT_STYLE: CSSProperties = { display: 'flow-root' };

/**
 * The layout of the app's extension routes (`app/(extensions)/layout.tsx`): marks the element the dashboard sizes
 * the frame to, so loading states and refusals are measured as well as blocks. It draws nothing of its own; keep
 * viewport-height rules (`min-h-screen`, `h-dvh`) out of extension routes, or the frame grows to its maximum.
 */
export function OpencalsExtensionLayout({ children }: OpencalsExtensionLayoutProps): ReactElement {
	return (
		<div data-opencals-extension="" style={LAYOUT_STYLE}>
			{children}
		</div>
	);
}
