import type { OpencalsLogger } from '../app/types';

/** Options of `createOpencalsProxy`. */
export interface OpencalsProxyOptions {
	/**
	 * The dashboard origin that frames the app, such as `https://app.opencals.com`, or a function giving it on the
	 * first request (so configuration is read at runtime, not at build time).
	 */
	dashboardOrigin: string | (() => string);
	/** Where the line about a missing setting goes. Default: one JSON line on the console. */
	log?: OpencalsLogger;
}
