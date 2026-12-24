import {
	exchangeToken,
	TokenExchangeError,
	type ExchangeTokenResult,
	type TokenKind,
} from '@opencals/app-bridge/server';
import { describeError } from './describe-error';
import { subjectTokenOf } from './session';
import { recordKey } from './token-keys';
import type { AppSession } from '../session/types';
import type { TokenCipher, TokenRecord, TokenRecordStore } from '../storage/types';
import { TokenExchangeRetryableError } from '../tokens/errors';
import type { AdminToken, AppTokenStore, CallResult, TokenCall, TokenResult } from '../tokens/types';

/**
 * A stored token is used only while it has at least this long left, so a call made with it doesn't fail on expiry
 * halfway.
 */
const EXPIRY_MARGIN_SECONDS = 60;

/** One structured log line about tokens: ids, kinds and error codes only, never a token. */
export type TokenLog = (message: string, fields: Record<string, unknown>) => void;

export interface TokenStoreOptions {
	records: TokenRecordStore;
	/** Encrypts tokens at rest, bound to the `app` encryption context below. */
	cipher: TokenCipher;
	/** The app's handle: the `app` of each token blob's encryption context and the prefix of its record keys. */
	app: string;
	/** The Opencals OAuth token endpoint (`<api>/oauth/token`). */
	tokenUrl: string;
	clientId: string;
	clientSecret: string;
	now?: () => number;
	/** Replaces the bridge's `exchangeToken`, for tests. */
	exchange?: typeof exchangeToken;
	/** Gets ids, kinds and error codes only, never a token. */
	log?: TokenLog;
}

/**
 * Admin API tokens got by exchanging dashboard session tokens. Exchanges are rate limited, so a token is exchanged
 * only when none is stored or the stored one is about to expire, and is kept encrypted between requests: member
 * tokens per store and member, store tokens per store.
 */
export function createTokenStore(options: TokenStoreOptions): AppTokenStore {
	const store = new ExchangingTokenStore(options);

	return {
		getMemberToken: (session) => store.get(session, 'personal'),
		getStoreToken: (session) => store.get(session, 'store'),
		withMemberToken: (session, call) => store.with(session, 'personal', call),
		withStoreToken: (session, call) => store.with(session, 'store', call),
	};
}

class ExchangingTokenStore {
	private readonly now: () => number;
	private readonly exchange: typeof exchangeToken;
	/** Concurrent first uses in one server share one exchange. */
	private readonly inFlight = new Map<string, Promise<TokenResult>>();

	constructor(private readonly options: TokenStoreOptions) {
		this.now = options.now ?? Date.now;
		this.exchange = options.exchange ?? exchangeToken;
	}

	async get(session: AppSession, kind: TokenKind): Promise<TokenResult> {
		if (kind === 'store' && session.level === 'personal') {
			return { ok: false, reason: 'no_access', error: 'level_too_low' };
		}

		const key = recordKey(this.options.app, session, kind);
		const stored = await this.options.records.get(key);

		const accessToken =
			stored && isUsable(stored, this.now()) ? await this.readable(stored, session, kind, key) : null;

		if (stored && accessToken !== null) {
			return { ok: true, token: this.adminToken(kind, key, stored, accessToken) };
		}

		return this.exchangeOnce(session, kind, key);
	}

	/**
	 * The stored token, or null when its blob can never decrypt (a damaged row, a changed key). That row is deleted,
	 * so the caller exchanges once instead of failing on every request until the row expires. Passing failures (a key
	 * service throttling, a timeout, a 5xx) are rethrown and the row stays: exchanges are capped per hour.
	 */
	private async readable(
		stored: TokenRecord,
		session: AppSession,
		kind: TokenKind,
		key: string,
	): Promise<string | null> {
		try {
			return await this.options.cipher.decrypt(
				stored.tokenEnc,
				encryptionContext(this.options.app, session, kind),
			);
		} catch (error) {
			if (!isIntegrityError(error)) {
				throw error;
			}

			this.options.log?.('token_unreadable', { kind, storeId: session.storeId, ...describeError(error) });
			await this.options.records.delete(key, stored.tokenEnc);
			return null;
		}
	}

	/** Runs `call`; on a 401 forgets the token, gets a fresh one and runs `call` once more. */
	async with<R>(session: AppSession, kind: TokenKind, call: TokenCall<R>): Promise<CallResult<R>> {
		const first = await this.get(session, kind);

		if (!first.ok) {
			return first;
		}

		try {
			return { ok: true, value: await call(first.token.accessToken) };
		} catch (error) {
			if (!isUnauthorized(error)) {
				throw error;
			}
		}

		await first.token.invalidate();
		const second = await this.get(session, kind);

		return second.ok ? { ok: true, value: await call(second.token.accessToken) } : second;
	}

	private async exchangeOnce(session: AppSession, kind: TokenKind, key: string): Promise<TokenResult> {
		const pending = this.inFlight.get(key) ?? this.exchangeAndStore(session, kind, key);
		this.inFlight.set(key, pending);

		try {
			return await pending;
		} finally {
			this.inFlight.delete(key);
		}
	}

	private async exchangeAndStore(session: AppSession, kind: TokenKind, key: string): Promise<TokenResult> {
		let result: ExchangeTokenResult;
		const issuedAt = this.now();

		try {
			result = await this.exchange({
				tokenUrl: this.options.tokenUrl,
				clientId: this.options.clientId,
				clientSecret: this.options.clientSecret,
				subjectToken: subjectTokenOf(session),
				kind,
			});
		} catch (error) {
			return this.refusal(error, session, kind);
		}

		const record: TokenRecord = {
			tokenEnc: await this.options.cipher.encrypt(
				result.accessToken,
				encryptionContext(this.options.app, session, kind),
			),
			expiresAt: result.expiresIn === null ? null : Math.floor(this.now() / 1000) + result.expiresIn,
			...(result.scope === undefined ? {} : { scope: result.scope }),
			issuedAt,
		};

		const stored = await this.options.records.put(key, record);
		this.options.log?.('token_exchanged', { kind, storeId: session.storeId, lifetime: result.expiresIn, stored });

		return stored
			? { ok: true, token: this.adminToken(kind, key, record, result.accessToken) }
			: this.later(session, kind, key, record, result.accessToken);
	}

	/**
	 * Another server stored a token from a later exchange while this one ran; Opencals may have superseded ours, so
	 * the stored one is used. Ours is the fallback when the stored one is gone, about to expire or unreadable.
	 */
	private async later(
		session: AppSession,
		kind: TokenKind,
		key: string,
		ours: TokenRecord,
		ourToken: string,
	): Promise<TokenResult> {
		const current = await this.options.records.get(key);
		const usable = current && isUsable(current, this.now()) ? current : null;
		const accessToken = usable ? await this.readable(usable, session, kind, key) : null;

		return usable && accessToken !== null
			? { ok: true, token: this.adminToken(kind, key, usable, accessToken) }
			: { ok: true, token: this.adminToken(kind, key, ours, ourToken) };
	}

	/** No access is a result; `slow_down` is retryable; anything else is thrown as it came. */
	private refusal(error: unknown, session: AppSession, kind: TokenKind): TokenResult {
		if (!(error instanceof TokenExchangeError)) {
			throw error;
		}

		this.options.log?.('token_exchange_refused', { kind, storeId: session.storeId, error: error.error });

		if (error.error === 'invalid_grant' || error.error === 'unauthorized_client') {
			return { ok: false, reason: 'no_access', error: error.error };
		}

		if (error.error === 'slow_down') {
			throw new TokenExchangeRetryableError(error.status);
		}

		throw error;
	}

	private adminToken(kind: TokenKind, key: string, record: TokenRecord, accessToken: string): AdminToken {
		return {
			kind,
			accessToken,
			expiresAt: record.expiresAt,
			...(record.scope === undefined ? {} : { scope: record.scope }),
			issuedAt: record.issuedAt,
			invalidate: () => this.forget(key, record),
		};
	}

	/** Deletes the record only while it still holds this token: another request may have stored a newer one. */
	private async forget(key: string, record: TokenRecord): Promise<void> {
		await this.options.records.delete(key, record.tokenEnc);
	}
}

/**
 * Binds a blob to its app and row: a blob copied to another member's, store's or app's row won't decrypt there. A key
 * service's policy can also allow only the app's own `app` context.
 */
function encryptionContext(app: string, session: AppSession, kind: TokenKind): Record<string, string> {
	return kind === 'personal'
		? { app, store: session.storeId, user: session.userId, field: 'opencals-member-token' }
		: { app, store: session.storeId, field: 'opencals-store-token' };
}

function isUsable(record: TokenRecord, nowMs: number): boolean {
	return record.expiresAt === null || record.expiresAt - EXPIRY_MARGIN_SECONDS > Math.floor(nowMs / 1000);
}

/** Errors that mean a blob will never decrypt: the envelope's, and AWS KMS's for its data keys. */
const INTEGRITY_ERRORS = new Set(['EnvelopeIntegrityError', 'InvalidCiphertextException', 'IncorrectKeyException']);

function isIntegrityError(error: unknown): boolean {
	return error instanceof Error && INTEGRITY_ERRORS.has(error.name);
}

function isUnauthorized(error: unknown): boolean {
	return typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 401;
}
