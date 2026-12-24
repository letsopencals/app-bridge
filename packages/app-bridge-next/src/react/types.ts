import type { NavMenuItem } from '@opencals/app-bridge/protocol';
import type { ReactNode } from 'react';
import type { ExtensionRefusal, Unauthorized } from '../app/types';
import type { OAuthPopupStartResult } from '../oauth-popup/types';

/** Props of `<OpencalsProvider>`. */
export interface OpencalsProviderProps {
	/** The app. */
	children: ReactNode;
	/** Writes the dashboard's theme tokens as CSS variables on `<html>`. Default true. */
	applyHostTheme?: boolean;
	/** The app's links under its entry in the dashboard sidebar; paths are within the app. */
	navMenu?: NavMenuItem[];
	/**
	 * Sets the `dark` class on `<html>` while the dashboard is dark, so Tailwind `dark:` styles follow it. Default
	 * true.
	 */
	darkClass?: boolean;
}

/** Props of `<OpencalsSessionRefresh>`. */
export interface OpencalsSessionRefreshProps {
	/**
	 * Shown while the fresh session is on its way, and outside the dashboard, where none will come. Default: "Open
	 * this app from your Opencals dashboard."
	 */
	children?: ReactNode;
}

/** Where a popup flow is. */
export type OAuthPopupPhase =
	/** `notice: 'popup_closed'`: the member closed the popup before the server had an outcome. */
	| { phase: 'idle'; notice?: 'popup_closed' }
	| { phase: 'waiting' }
	/** The browser blocked the popup; the member opens it with another click (`reopen`). */
	| { phase: 'blocked'; flow: OAuthPopupFlow }
	| { phase: 'connected' }
	| { phase: 'failed'; reason: string };

/** How a flow ended. */
export type OAuthPopupOutcomePhase = Extract<OAuthPopupPhase, { phase: 'connected' } | { phase: 'failed' }>;

/** What the popup needs from the frame: the flow's page and the one-time secret only this popup may use. */
export interface OAuthPopupFlow {
	/** The popup's first page. */
	url: string;
	/** Handed to the popup in `window.name`. */
	secret: string;
}

/** Options of `useOAuthPopup`. */
export interface UseOAuthPopupOptions {
	/** The server action that starts a flow (`popup.start` behind your own access checks). */
	start: () => Promise<OAuthPopupStartResult | Unauthorized>;
	/** The status route the frame polls, `POST` with `{ state }`. */
	statusPath: string;
	/** Runs once the flow connected, such as to refresh the page's data. */
	onConnected: () => void;
}

/** What `useOAuthPopup` returns. */
export interface OAuthPopupControls {
	/** Where the current flow is. */
	status: OAuthPopupPhase;
	/** Starts a flow; call it from the click handler itself, or the browser blocks the popup. */
	start(): Promise<void>;
	/** Opens the popup of a blocked flow, from the member's next click. */
	reopen(flow: OAuthPopupFlow): void;
}

/** Props of `<ExtensionBlock>`. */
export interface ExtensionBlockProps {
	/** The block's content. */
	children?: ReactNode;
	/**
	 * Hides the block, for a record it has nothing to show for: the dashboard shows nothing for it, card and heading
	 * included. Default false.
	 */
	hidden?: boolean;
	/** Kept for compatibility: still sent while hidden (cut to 60 characters), but the dashboard no longer shows it. */
	summary?: string;
	/** Classes on the content element, which keeps its own padding. */
	className?: string;
}

/** Props of `<OpencalsExtensionLayout>`. */
export interface OpencalsExtensionLayoutProps {
	/** The extension route. */
	children?: ReactNode;
}

/** Props of `<OpencalsOpenInApp>`. */
export interface OpencalsOpenInAppProps {
	/** The message. Default: "This can't be shown here right now." */
	children?: ReactNode;
	/** The button's label. Default: "Open in app". */
	label?: string;
	/** Where the app's full page opens, absolute within the app. Default: its home. */
	path?: string;
	/** Classes on the state's element, which keeps its own padding. */
	className?: string;
	/**
	 * `authenticate.extension()`'s `reason`. With `missing` (the frame was reloaded without its token), the state asks
	 * the dashboard for a token once and reloads the document with it; a refusal after that stays as it is.
	 */
	reason?: ExtensionRefusal;
}
