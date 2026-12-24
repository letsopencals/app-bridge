/**
 * The envelope of every message between the dashboard (the host) and an embedded app's frame.
 *
 * @typeParam T - The message type, such as `'toast'`.
 * @typeParam P - The payload that type carries.
 */
export interface BridgeMessage<T extends string = string, P = unknown> {
	/**
	 * Always `'opencals-app-bridge'` (`BRIDGE_SOURCE`); tells bridge messages apart from anything else posted to the
	 * window.
	 */
	source: 'opencals-app-bridge';
	/** The protocol version (`BRIDGE_VERSION`). */
	v: 1;
	/** What the message asks for or announces. */
	type: T;
	/** Pairs a request with its reply (`session-token`, `confirm`). */
	id?: string;
	/** The data of the message, validated per `type` by the receiver. */
	payload?: P;
}

/** The dashboard's colour scheme. */
export type ColorScheme = 'light' | 'dark';

/**
 * What the dashboard tells an app about where it is open. Sent once the app reports `ready`, and again when the
 * dashboard's theme changes.
 */
export interface HostContext {
	/** The store the app is open in. */
	storeId: string;
	/** The dashboard's language, such as `en`. */
	locale: string;
	/** The store's IANA time zone, such as `Europe/London`. */
	timezone: string;
	/** The store's currency code, such as `GBP`. */
	currency: string;
	/** CSS variable name (without `--`) to value; the app applies them to override its theme. */
	theme: Record<string, string>;
	/** The dashboard's origin, such as `https://app.opencals.com`. */
	dashboardOrigin: string;
	/**
	 * The dashboard's colour scheme. An app sets the same `color-scheme` on its page, because a browser paints a frame
	 * whose colour scheme differs from the page around it on an opaque canvas. Absent from an older dashboard.
	 */
	colorScheme?: ColorScheme;
}

/** A move to another path within the app, in either direction. */
export interface NavigatePayload {
	/** An absolute, normalised path within the app, such as `/rules/3?tab=times`. */
	path: string;
	/** Replace the current history entry instead of adding one. */
	replace?: boolean;
}

/** A dashboard page, written `opencals://admin/<path>`, such as `opencals://admin/appointments/42`. */
export type RedirectTarget = `opencals://${string}`;

/** Asks the dashboard to leave the app for one of its own pages. */
export interface RedirectPayload {
	/** The dashboard page to open. */
	to: RedirectTarget;
}

/** Where `open` loads a URL: the whole browser tab, or a new one. */
export type OpenTarget = '_top' | '_blank';

/** Asks the dashboard to open an external URL. */
export interface OpenPayload {
	/** An absolute http(s) URL without credentials. */
	url: string;
	/** Where the URL opens. */
	target: OpenTarget;
}

/** How a toast is styled. */
export type ToastKind = 'success' | 'error' | 'info';

/** A short notice the dashboard shows over the app. */
export interface ToastPayload {
	/** The text, up to 2000 characters. */
	message: string;
	/** How the toast is styled; optional. */
	kind?: ToastKind;
}

/** Shows or hides the dashboard's loading indicator for the app. */
export interface LoadingPayload {
	/** True while the app is busy. */
	on: boolean;
}

/** A button in the dashboard title bar. A click comes back as a `title-bar-action` message with its `id`. */
export interface TitleBarAction {
	/** Identifies the action in the click message; up to 128 characters. */
	id: string;
	/** The button text; up to 100 characters. */
	label: string;
}

/** A link in the title bar's breadcrumb trail. */
export interface TitleBarBreadcrumb {
	/** The link text; up to 100 characters. */
	label: string;
	/** An absolute, normalised path within the app. */
	path: string;
}

/** The dashboard title bar above the app frame. */
export interface TitleBarPayload {
	/** The heading; up to 200 characters. */
	title: string;
	/** Links before the title, outermost first; at most 20. */
	breadcrumbs?: TitleBarBreadcrumb[];
	/** The main button. */
	primaryAction?: TitleBarAction;
	/** Further buttons; at most 20. */
	secondaryActions?: TitleBarAction[];
}

/** A link under the app's entry in the dashboard sidebar. */
export interface NavMenuItem {
	/** The link text; up to 100 characters. */
	label: string;
	/** An absolute, normalised path within the app, outside `/apps/`. */
	path: string;
}

/** The app's links in the dashboard sidebar. */
export interface NavMenuPayload {
	/** At most 20 links, in order. */
	items: NavMenuItem[];
}

/** Asks the member to confirm something in a dashboard dialog. */
export interface ConfirmPayload {
	/** The dialog heading; up to 200 characters. */
	title: string;
	/** The question; up to 2000 characters. */
	message: string;
	/** The confirm button's text; up to 100 characters. */
	confirmLabel?: string;
	/** Styles the confirm button as destructive. */
	destructive?: boolean;
}

/** The member's answer to a `confirm`. */
export interface ConfirmResultPayload {
	/** True when the member confirmed. */
	confirmed: boolean;
}

/** A fresh session token, in reply to a `session-token` request. */
export interface SessionTokenReplyPayload {
	/** The session token (a compact JWS). */
	token: string;
	/** When the token expires, as an ISO 8601 timestamp. */
	expiresAt: string;
}

/** A click on a title-bar button. */
export interface TitleBarActionPayload {
	/** The clicked action's `id`. */
	id: string;
}

/** Each message type an app sends to the dashboard, with the payload it carries. */
export interface AppToHostPayloads {
	/** The app is listening; the dashboard answers with `context`. */
	ready: undefined;
	/** Asks for a fresh session token; needs an `id`, which the reply carries. */
	'session-token': undefined;
	/** The app moved to another path; the dashboard's address bar and history follow. */
	navigate: NavigatePayload;
	/** Leave the app for a dashboard page. */
	redirect: RedirectPayload;
	/** Open an external URL. */
	open: OpenPayload;
	/** Show a toast. */
	toast: ToastPayload;
	/** Show or hide the loading indicator. */
	loading: LoadingPayload;
	/** Set the title bar; no payload clears it. */
	'title-bar': TitleBarPayload | undefined;
	/** Set the app's sidebar links. */
	'nav-menu': NavMenuPayload;
	/** Ask the member to confirm; needs an `id`, which the `confirm-result` reply carries. */
	confirm: ConfirmPayload;
	/** The app stopped waiting for the confirm with this `id` (timed out or unmounted): the host closes its dialog. */
	'confirm-cancel': undefined;
}

/** Each message type the dashboard sends to an app, with the payload it carries. */
export interface HostToAppPayloads {
	/** Where the app is open, and the theme to apply. */
	context: HostContext;
	/** The reply to a `session-token` request, with the same `id`. */
	'session-token': SessionTokenReplyPayload;
	/** The dashboard's back or forward button moved to another app path. */
	navigate: NavigatePayload;
	/** The member clicked a title-bar button. */
	'title-bar-action': TitleBarActionPayload;
	/** The reply to a `confirm`, with the same `id`. */
	'confirm-result': ConfirmResultPayload;
}

/** Any message an app sends to the dashboard, discriminated by `type`. */
export type AppToHostMessage = { [K in keyof AppToHostPayloads]: BridgeMessage<K, AppToHostPayloads[K]> }[keyof AppToHostPayloads];

/** Any message the dashboard sends to an app, discriminated by `type`. */
export type HostToAppMessage = { [K in keyof HostToAppPayloads]: BridgeMessage<K, HostToAppPayloads[K]> }[keyof HostToAppPayloads];
