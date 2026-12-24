import { forgetStore } from '../internal/forget-store';
import { createTokenStore } from '../internal/token-store';
import { EnvelopeCipher } from '../storage/envelope/envelope-cipher';
import { LocalDataKeyProvider } from '../storage/envelope/local-data-key-provider';
import type { OpencalsTokens } from '../tokens/types';
import type { TestTokensOptions } from './types';

/**
 * The token store `opencals.tokens` is made with, with the token endpoint and the clock replaced: for tests of code
 * that takes `OpencalsTokens`. Exchanges, reuse, the shared first exchange, later-token-wins writes and `forgetStore`
 * behave as in the app. Sessions must come from `sessionFromVerifiedClaims`, whose token is the exchange's subject.
 */
export function createTestTokens(options: TestTokensOptions): OpencalsTokens {
	const store = createTokenStore({
		records: options.records,
		cipher: options.cipher ?? new EnvelopeCipher(new LocalDataKeyProvider()),
		app: options.appHandle,
		tokenUrl: 'https://opencals.test/oauth/token',
		clientId: 'test-client',
		clientSecret: 'test-secret',
		now: options.now,
		exchange: options.exchange,
	});

	return { ...store, forgetStore: (storeId) => forgetStore(options.records, options.appHandle, storeId) };
}
