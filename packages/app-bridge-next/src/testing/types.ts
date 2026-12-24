import type { ExchangeTokenOptions, ExchangeTokenResult } from '@opencals/app-bridge/server';
import type { AppSession } from '../session/types';
import type { TokenCipher, TokenRecordStore } from '../storage/types';

/**
 * Stands in for the Opencals token endpoint: answers an exchange, or throws the bridge's `TokenExchangeError` to
 * refuse it (`invalid_grant` for no access, `slow_down` to be rate limited).
 */
export type TestTokenExchange = (request: ExchangeTokenOptions) => Promise<ExchangeTokenResult>;

/** Options of `createTestTokens`. */
export interface TestTokensOptions {
	/** The app's handle, as in `createOpencalsApp`: the prefix of the record keys and the encryption context. */
	appHandle: string;
	/** Where tokens are kept. Several token stores over one record store act as several servers of one app. */
	records: TokenRecordStore;
	/** Answers the exchanges. Its `subjectToken` is the token a test session was made with. */
	exchange: TestTokenExchange;
	/** Encrypts tokens at rest. Default: a local key made for this store. */
	cipher?: TokenCipher;
	/** This server's clock, in epoch milliseconds. Default: `Date.now`. */
	now?: () => number;
}

/** Options of `runAction`. */
export interface RunActionOptions {
	/** The session the action runs as; make it with `sessionFromVerifiedClaims`. */
	session: AppSession;
	/** The member's language, as the dashboard would send it (`de`). Default: English. */
	locale?: string;
}
