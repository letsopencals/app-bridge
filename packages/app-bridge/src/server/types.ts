import type { ExtensionTarget } from '../protocol/types';

/** The member's level on the app, as the session token's `lvl` claim carries it. */
export type SessionLevel = 'personal' | 'store' | 'manage';

/**
 * The record an extension token is bound to, as the `ext` claim carries it. Only a token minted for an extension
 * frame has one.
 */
export interface SessionExtensionClaim {
	/** Where the extension shows, from the app's stored declaration. */
	tgt: ExtensionTarget;
	/** The extension's handle. */
	h: string;
	/** The id of the appointment, order or customer the page shows. */
	rid: string;
}

/** Claims of a dashboard session token (`typ` `opencals-session+jwt`, ES256, 60 s). */
export interface SessionClaims {
	/** The Opencals API that minted the token. */
	iss: string;
	/** The app's OAuth client id. */
	aud: string;
	/** User id. */
	sub: string;
	/** Store id. */
	dest: string;
	/** The member's level on the app. */
	lvl: SessionLevel;
	/** Per-app pseudonymous login id. */
	sid: string;
	/** The token's unique id. */
	jti: string;
	/** Issued at, in seconds since the epoch. */
	iat: number;
	/** Not valid before, in seconds since the epoch. */
	nbf: number;
	/** Expires at, in seconds since the epoch. */
	exp: number;
	/** The record an extension frame is open for; absent from a full-page token. */
	ext?: SessionExtensionClaim;
}

/** The record an extension frame's session is bound to. */
export interface SessionExtension {
	/** Where the extension shows. */
	target: ExtensionTarget;
	/** The extension's handle. */
	handle: string;
	/** The id of the record: trust this, never an id the browser sends. */
	resourceId: string;
}

/** What `getSession` returns: the token's claims, plus `extension` when the token is bound to a record. */
export interface Session extends SessionClaims {
	/** The `ext` claim, spelled out; absent from a full-page session. */
	extension?: SessionExtension;
}

/** Where session tokens come from and who they are for. Every field is required to be non-empty. */
export interface VerifyOptions {
	/** The JWKS holding the signing keys: `<api>/oauth/jwks`. */
	jwksUrl: string;
	/** The expected `iss`: the Opencals API's issuer. */
	issuer: string;
	/** The expected `aud`: the app's OAuth client id. */
	audience: string;
	/** Seconds of leeway on `exp` and `nbf`. Default 10. */
	clockToleranceSec?: number;
}

/** Options for `getSession`: how to verify, and the request to read the token from. */
export interface GetSessionOptions extends VerifyOptions {
	/** The request headers; `Authorization: Bearer <token>` is read first. */
	headers: Headers;
	/** The page's query string; its `id_token` is the token on the first document load. */
	searchParams?: URLSearchParams;
}

/** Why a session token was refused. */
export type SessionTokenErrorCode = 'missing' | 'invalid' | 'expired' | 'wrong_audience' | 'wrong_issuer' | 'wrong_type';

/** Which Admin API token an exchange asks for: one acting as the member, or one acting for the store. */
export type TokenKind = 'personal' | 'store';

/** Options for `exchangeToken`. */
export interface ExchangeTokenOptions {
	/** The OAuth token endpoint, `<api>/oauth/token`: https, or http only on a loopback host. */
	tokenUrl: string;
	/** The app's OAuth client id. */
	clientId: string;
	/** The app's OAuth client secret. */
	clientSecret: string;
	/** The verified session token from the request. */
	subjectToken: string;
	/** The token to ask for. */
	kind: TokenKind;
}

/** A successful token exchange. */
export interface ExchangeTokenResult {
	/** The Admin API access token. */
	accessToken: string;
	/** Its lifetime in seconds, or null when it does not expire: reuse it until the Admin API answers 401. */
	expiresIn: number | null;
	/** The granted scopes, space-separated, when the response names them. */
	scope?: string;
	/** The token endpoint's JSON response as received. */
	raw: Record<string, unknown>;
}

/** The response headers every page an app serves into the dashboard frame carries. */
export type FrameHeaders = {
	/** `frame-ancestors <dashboard origin>`: only the dashboard may frame the page. */
	'Content-Security-Policy': string;
	/** `no-referrer`, so no request sends the first document's URL, which holds a session token, as the Referer. */
	'Referrer-Policy': string;
};
