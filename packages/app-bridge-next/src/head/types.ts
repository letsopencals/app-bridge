import type { OpencalsApp } from '../app/types';

/** Props of `<OpencalsHead>`. */
export interface OpencalsHeadProps {
	/** The app from `opencals.server.ts`; its dashboard origin and the member's language go into the head scripts. */
	app: OpencalsApp;
}
