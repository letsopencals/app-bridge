import type { TokenKind } from '@opencals/app-bridge/server';
import type { AppSession } from '../session/types';

/** An Admin API token for one member (`personal`) or the whole store (`store`). */
export interface AdminToken {
	/** Which token this is. */
	kind: TokenKind;
	/** The token, sent as `Authorization: Bearer` to the Admin API. Never log it. */
	accessToken: string;
	/** Epoch seconds, or null for a token without a lifetime: it is used until the Admin API answers 401. */
	expiresAt: number | null;
	/** The granted scopes, space-separated, when the exchange named them. */
	scope?: string;
	/**
	 * When the exchange that got it started (epoch milliseconds). Of two tokens for the same key, the later one is the
	 * one kept; copies of the token elsewhere can use it to keep the newer one too.
	 */
	issuedAt: number;
	/** Forgets this token, so the next use exchanges again. Call it when the Admin API answered 401. */
	invalidate(): Promise<void>;
}

/**
 * Opencals refused to give the app a token for this session: the member has no access to the app at this level
 * (`invalid_grant`), the app is not embedded (`unauthorized_client`), or a personal-level member asked for a store
 * token (`level_too_low`). Show a "no access" state; trying again won't help.
 */
export interface NoAccess {
	/** Always false. */
	ok: false;
	/** Always `no_access`. */
	reason: 'no_access';
	/** Why. */
	error: 'invalid_grant' | 'unauthorized_client' | 'level_too_low';
}

/** A token got for a session. */
export interface TokenGranted {
	/** Always true. */
	ok: true;
	/** The token. */
	token: AdminToken;
}

/** A token, or the reason there is none. */
export type TokenResult = TokenGranted | NoAccess;

/** What a call made with a token answered. */
export interface CallSucceeded<R> {
	/** Always true. */
	ok: true;
	/** What the call returned. */
	value: R;
}

/** What a call made with a token answered, or the reason it couldn't run. */
export type CallResult<R> = CallSucceeded<R> | NoAccess;

/** A call that uses an Admin API token. */
export type TokenCall<R> = (accessToken: string) => Promise<R>;

/**
 * Admin API tokens got by exchanging dashboard session tokens. Exchanges are rate limited, so a token is exchanged
 * only when none is stored or the stored one is about to expire, and kept encrypted between requests: member tokens
 * per store and member, store tokens per store.
 */
export interface AppTokenStore {
	/** The member's own token (personal access), exchanged on first use and reused until it expires. */
	getMemberToken(session: AppSession): Promise<TokenResult>;
	/** The store's token (store access, for `store` and `manage` level members), exchanged on first use. */
	getStoreToken(session: AppSession): Promise<TokenResult>;
	/**
	 * Runs `call` with the member's token. When `call` throws a 401 (an error with `status: 401`, as the Admin SDK's
	 * errors carry), the token is forgotten, exchanged once more and `call` runs again once.
	 */
	withMemberToken<R>(session: AppSession, call: TokenCall<R>): Promise<CallResult<R>>;
	/** `withMemberToken` with the store's token. */
	withStoreToken<R>(session: AppSession, call: TokenCall<R>): Promise<CallResult<R>>;
}

/** The app's token store, plus erasing a store's tokens. */
export interface OpencalsTokens extends AppTokenStore {
	/**
	 * Deletes every token the app keeps for the store, member and store tokens alike, and answers how many. For
	 * `shop/redact`.
	 */
	forgetStore(storeId: string): Promise<number>;
}
