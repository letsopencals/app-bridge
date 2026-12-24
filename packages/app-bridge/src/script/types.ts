/** What the head script puts on `window.__opencalsBridge`: frozen, and only ever set once per page. */
export interface OpencalsBridge {
	/** The dashboard origin baked into the script; the only origin messages go to or are accepted from. */
	readonly dashboardOrigin: string;
	/**
	 * The current session token, fetched from the dashboard when it is missing or has less than 10 s left. Time left
	 * is counted on the device clock from when the token arrived, using its lifetime (`exp - iat`), so a device clock
	 * that is off does not matter.
	 */
	getToken(): Promise<string>;
	/** A new session token from the dashboard, whatever the current one's expiry. */
	refreshToken(): Promise<string>;
	/** `fetch` with the session token that, on a same-origin 401, refreshes the token once and retries (the patched `window.fetch`). */
	fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
	/** Present only in an extension frame: one the dashboard opened with `ext=1`. */
	readonly extension?: OpencalsExtensionBridge;
}

/**
 * The head script in an extension frame. It measures the content and reports its height to the dashboard once per
 * animation frame; it is the only sender of those reports, and each carries the whole state.
 */
export interface OpencalsExtensionBridge {
	/**
	 * Marks the block hidden (the dashboard shows nothing of it and keeps the frame loaded) or shown. `summary` is
	 * kept for compatibility; the dashboard doesn't show it.
	 * Sent with the next size report; `useExtensionHidden` calls it for React apps.
	 */
	setHidden(hidden: boolean, summary?: string): void;
}

/** Options for `bridgeHeadScript`. */
export interface HeadScriptOptions {
	/**
	 * The dashboard's origin, such as `https://app.opencals.com`, from server config. Never take it from the `host`
	 * query parameter. A bare https origin (http only for `localhost`, `127.0.0.1` or `[::1]`), with or without a
	 * trailing slash.
	 */
	dashboardOrigin: string;
}

declare global {
	interface Window {
		/** Set by the head script inside the dashboard frame; absent on pages without it. */
		__opencalsBridge?: OpencalsBridge;
	}
}
