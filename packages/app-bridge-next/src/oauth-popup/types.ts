import type { OpencalsLogger } from '../app/types';
import type { AppSession } from '../session/types';
import type { OAuthStateRecord, OAuthStateStore } from '../storage/types';
import type { RouteHandler } from '../webhooks/types';

/** A title and a message, as a popup page shows them. */
export interface PopupPageText {
	/** The page's heading (and `<title>`). */
	title: string;
	/** One sentence under it. */
	message: string;
}

/** A popup page's own words around its text: its language and the Close button a failure page has. */
export interface PopupFrameText {
	/** The page's language tag (`<html lang>`). Default `en`. */
	lang?: string;
	/** The Close button of a page that stays open. Default "Close". */
	close?: string;
	/** Under the Close button. Default "Then go back to Opencals to try again." */
	backToApp?: string;
}

/** The fixed pages of the popup, and its pages' own words. Defaults are English and name the provider (`providerName`). */
export interface OAuthPopupTexts extends PopupFrameText {
	/** The popup's first page, while it hands over to the provider. Default: "Connecting <provider>", "Opening <provider>…". */
	handoff?: PopupPageText;
	/** A link that can't go on: unknown, used, expired, or opened outside the popup the app opened. */
	expired?: PopupPageText;
	/** The callback came to another browser than the one that went on to the provider. */
	otherBrowser?: PopupPageText;
	/** Something failed (storage, the provider) before an outcome could be decided. */
	unavailable?: PopupPageText;
}

/** The app's paths of the popup flow. Defaults are derived from `provider`. */
export interface OAuthPopupPaths {
	/** The popup's first page (`GET`). Default: `/<provider>/connect`. */
	connect?: string;
	/** Where that page exchanges the popup's secret for the provider URL (`POST`). Default: `/api/<provider>/consent-start`. */
	consentStart?: string;
}

/** What the provider's redirect brought back to the callback, for a flow this browser started. */
export interface OAuthCallback {
	/** The flow's `state`. */
	state: string;
	/** The flow as it was claimed: its member, store, dashboard login and subject. */
	flow: OAuthStateRecord;
	/** The provider's `code` query value, if any. */
	code: string | null;
	/** The provider's `error` query value, if any (such as `access_denied`). */
	error: string | null;
}

/** The flow completed: the popup says so and closes. */
export interface OAuthPopupConnected {
	/** Always `connected`. */
	status: 'connected';
	/** What the popup shows. */
	page: PopupPageText;
}

/** The flow failed: the reason is recorded for the frame's poll, and the popup says what happened. */
export interface OAuthPopupFailed {
	/** Always `failed`. */
	status: 'failed';
	/** A short code the frame's poll gets, never a provider message. */
	reason: string;
	/** What the popup shows. */
	page: PopupPageText;
	/** The popup page's HTTP status. Default 400. */
	httpStatus?: number;
}

/** How the app finished a callback. */
export type OAuthPopupOutcome = OAuthPopupConnected | OAuthPopupFailed;

/** Configuration of one provider's consent popup. */
export interface OAuthPopupConfig {
	/**
	 * The provider's id, lower-case (`google`): names the binding cookie (`ocal_<provider>_flow`), the log events
	 * (`<provider>_state_refused` and so on) and the default paths.
	 */
	provider: string;
	/** The provider's name as members read it (`Google`), for the default page texts. */
	providerName: string;
	/** The provider's origin (`https://accounts.google.com`): the popup only ever goes on to a URL under it. */
	providerOrigin: string;
	/** The app's public origin; https gets a `__Host-` cookie. A function is read on each request. */
	appUrl: string | (() => string);
	/** The flows, by `state`. */
	states: OAuthStateStore;
	/**
	 * The verified session of a request, for the frame's status poll, from its `Authorization: Bearer` header only;
	 * `opencals.authenticate.optional({ source: 'bearer' })` fits.
	 */
	readSession(request: Request): Promise<AppSession | null>;
	/** The provider's consent URL for `state`. */
	authorizeUrl(state: string): string;
	/**
	 * Finishes a callback of a flow this browser started: checks the flow's subject is still valid, exchanges the
	 * `code`, keeps the result. Answers the outcome; throwing records the flow as failed (`unavailable`).
	 */
	exchangeCode(callback: OAuthCallback): Promise<OAuthPopupOutcome>;
	/** Runs once a connected outcome is recorded, such as to log it. */
	onLinked?(flow: OAuthStateRecord): void | Promise<void>;
	/** How long a flow may take, from the click to the provider's redirect back. Default 600 seconds. */
	ttlSeconds?: number;
	/** Overrides the default paths. */
	paths?: OAuthPopupPaths;
	/**
	 * Overrides the default page texts. A function gets the member's language (one `locale` gave when the flow
	 * started, or the connect link carried) and answers the texts in it; it gets `null` where no flow tells it, such
	 * as for a callback with an unknown state.
	 */
	texts?: OAuthPopupTexts | ((locale: string | null) => OAuthPopupTexts | Promise<OAuthPopupTexts>);
	/**
	 * The member's language in the server action that starts a flow (`opencals.locale` fits). It is kept with the
	 * flow and put on the connect link, so the popup's pages and `exchangeCode` (`flow.locale`) can answer in it.
	 */
	locale?(): Promise<string>;
	/** Where log lines go. */
	log: OpencalsLogger;
}

/** A started flow, for the frame: it hands `secret` to the popup and polls with `state`. */
export interface OAuthPopupStarted {
	/** Always true. */
	ok: true;
	/** The flow's id; the frame polls with it. */
	state: string;
	/** One-time: the frame writes it into the popup's `window.name`; only that popup may go on to the provider. */
	secret: string;
	/** The popup's first page. */
	url: string;
}

/** The app refused to start a flow, such as for a member without access. */
export interface OAuthPopupRefused {
	/** Always false. */
	ok: false;
	/** A short code, shown as the failure reason. */
	error: string;
}

/** What a server action starting a popup flow answers. */
export type OAuthPopupStartResult = OAuthPopupStarted | OAuthPopupRefused;

/** What the frame's poll answers: never anything about the provider account or its tokens. */
export type OAuthPopupStatus = { status: 'pending' } | { status: 'connected' } | { status: 'failed'; reason: string };

/** One provider's consent popup: the start, and the four route handlers. */
export interface OAuthPopup {
	/**
	 * Starts a flow for the session's member, bound to the member, store and dashboard login and to `subject` (what
	 * the flow completes, such as a connection id). Call it from a server action and answer the result.
	 */
	start(session: AppSession, subject: string): Promise<OAuthPopupStarted>;
	/** `GET` handler of `paths.connect`: the popup's first page. */
	connect: RouteHandler;
	/** `POST` handler of `paths.consentStart`. */
	consentStart: RouteHandler;
	/** `GET` handler of the provider's redirect URI. */
	callback: RouteHandler;
	/** `POST` handler the frame polls (`{ state }` in the body). */
	status: RouteHandler;
}
