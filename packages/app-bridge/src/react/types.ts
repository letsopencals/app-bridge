import type { ReactNode } from 'react';
import type { ConfirmPayload, ExtensionTarget, OpenTarget, RedirectTarget, ToastKind } from '../protocol/types';

/** Moves the app's router to `path`, replacing the current history entry when `replace` is true. */
export type NavigateHandler = (path: string, replace: boolean) => void;

/** Props of `AppBridgeProvider`. */
export interface AppBridgeProviderProps {
	/** The app. */
	children: ReactNode;
	/** Called when the dashboard's back/forward buttons move to another app path; navigate the app's router there. */
	onNavigate?: NavigateHandler;
	/** Writes the host's theme tokens as CSS variables on `<html>`. Default true. */
	applyHostTheme?: boolean;
}

/** Shows a dashboard toast. */
export type ToastFunction = (message: string, kind?: ToastKind) => void;

/** Options for a `NavigateFunction` call. */
export interface NavigateOptions {
	/** Replace the dashboard's current history entry instead of adding one. */
	replace?: boolean;
}

/** Tells the dashboard the app moved to `path`, an absolute path within the app. */
export type NavigateFunction = (path: string, options?: NavigateOptions) => void;

/** Receives the `id` of a clicked title-bar action. */
export type TitleBarActionHandler = (id: string) => void;

/** Asks the member to confirm in a dashboard dialog; resolves with the answer, or false when there is none. */
export type ConfirmFunction = (payload: ConfirmPayload) => Promise<boolean>;

/** The lower-level calls `useAppBridge` returns. */
export interface AppBridgeApi {
	/** True inside the dashboard frame with the head script loaded; every call is a no-op otherwise. */
	connected: boolean;
	/** Leaves the app for a dashboard page, such as `opencals://admin/appointments/42`. */
	redirect(to: RedirectTarget): void;
	/** Opens an absolute http(s) URL in a new tab (`_blank`, the default) or the whole tab (`_top`). */
	open(url: string, target?: OpenTarget): void;
	/** Shows or hides the dashboard's loading indicator. */
	setLoading(on: boolean): void;
}

/** Options for `ExtensionApi.close`. */
export interface CloseExtensionOptions {
	/** Refresh the dashboard page's data and the app's blocks on it after the dialog closes. */
	refresh?: boolean;
}

/** The extension a frame shows, and the calls only an extension makes. */
export interface ExtensionApi {
	/** Where the extension shows, such as `appointment.details.block`. */
	target: ExtensionTarget;
	/** The extension's handle from the app's declaration. */
	handle: string;
	/**
	 * The id of the record the page shows, for display and links. A server action must take the record from the
	 * session token, never from this.
	 */
	resourceId: string;
	/** Closes the action's dialog; blocks can't close. */
	close(options?: CloseExtensionOptions): void;
	/** Opens the app's full page in the dashboard at `path` (absolute, within the app), or its home. */
	openApp(path?: string): void;
}
