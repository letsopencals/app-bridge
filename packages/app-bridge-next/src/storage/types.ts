/** Single-use keys with a time to live: webhook delivery ids, OAuth states and the like. */
export interface NonceStore {
	/** Records the key; false when it was already recorded and hasn't expired. Must be atomic. */
	claim(key: string, ttlSeconds: number): Promise<boolean>;
	/** Whether the key is recorded and hasn't expired. */
	has(key: string): Promise<boolean>;
	/** Forgets a key, so a failed piece of work can be retried. */
	release(key: string): Promise<void>;
}

/** An Opencals Admin API token as stored: the token itself is an encrypted blob. */
export interface TokenRecord {
	/** `TokenCipher` output; never the plain token. */
	tokenEnc: string;
	/** Epoch seconds, or null for a token without a lifetime (kept until the API refuses it). */
	expiresAt: number | null;
	/** The granted scopes, space-separated, when the exchange named them. */
	scope?: string;
	/**
	 * When the exchange that got this token started (epoch milliseconds). Of two exchanges for the same key, the
	 * later one wins: Opencals may supersede the earlier token.
	 */
	issuedAt: number;
}

/**
 * Admin API tokens an app got by exchanging session tokens, by key (`<app>#member#<store>#<user>`,
 * `<app>#store#<store>`).
 */
export interface TokenRecordStore {
	/** The record under `key`, or null. */
	get(key: string): Promise<TokenRecord | null>;
	/** Stores the record unless the stored one has the same or a later `issuedAt`; true when it was stored. */
	put(key: string, record: TokenRecord): Promise<boolean>;
	/** Deletes the record, only while it still holds `tokenEnc` when one is given (never a newer token). */
	delete(key: string, tokenEnc?: string): Promise<void>;
	/**
	 * Deletes every record whose key starts with `prefix` (all of a store's member tokens on `shop/redact`) and
	 * answers how many. May read the whole table: for rare erasures, not for requests.
	 */
	deleteByPrefix(prefix: string): Promise<number>;
}

/**
 * Who started an OAuth popup flow with a third party (such as Google consent from an embedded page): the session's
 * member, store and dashboard login, and what the result is for. The popup's callback has no session, so the flow is
 * found by its `state`, and the result is read back only by a session with the same member, store and login.
 */
export interface OAuthStateBinding {
	/** The member who started the flow. */
	userId: string;
	/** The store the member started it in. */
	storeId: string;
	/** The session token's `sid`: one dashboard login of the member. */
	sid: string;
	/** What the flow completes, such as a connection id. */
	subject: string;
	/** The member's language when the flow started, for the popup's pages. Absent on a flow started without one. */
	locale?: string;
}

/** `pending` until the callback claims it (`completing`), then `connected` or `failed`. */
export type OAuthStateStatus = 'pending' | 'completing' | 'connected' | 'failed';

/** A flow as stored. */
export interface OAuthStateRecord extends OAuthStateBinding {
	/** Where the flow is. */
	status: OAuthStateStatus;
	/** Why a flow failed: a short code, never a provider message. */
	reason?: string;
	/** Hash of the value in the cookie of the browser that went on to the provider; set once. */
	browserHash?: string;
	/**
	 * Hash of the one-time secret the starting page handed to the popup it opened; only that popup may go on to the
	 * provider. Absent on a state created without one.
	 */
	popupSecretHash?: string;
	/** Epoch seconds. */
	expiresAt: number;
}

/** How a claimed flow ended. */
export interface OAuthStateOutcome {
	/** The final status. */
	status: 'connected' | 'failed';
	/** Why it failed: a short code, never a provider message. */
	reason?: string;
}

/**
 * OAuth popup flows by `state`. A state is created once, claimed by one callback only while pending and unexpired,
 * and then holds the outcome until it expires. Implementations should key rows by a hash of the state, so the table
 * never holds one that works.
 */
export interface OAuthStateStore {
	/** `popupSecretHash`: the hash of the secret the starting page hands to its popup (see `OAuthStateRecord`). */
	create(state: string, binding: OAuthStateBinding, ttlSeconds: number, popupSecretHash?: string): Promise<void>;
	/** The unexpired record, whatever its status; null when unknown or expired. */
	get(state: string): Promise<OAuthStateRecord | null>;
	/**
	 * Binds a pending, unexpired flow to the browser that goes on to the provider (the hash of a value in its cookie).
	 * Only once: false when the flow is unknown, expired, no longer pending or already bound.
	 */
	bindBrowser(state: string, browserHash: string): Promise<boolean>;
	/** Moves a pending, unexpired record to `completing` and answers it; null for any other (single use). */
	claim(state: string): Promise<OAuthStateRecord | null>;
	/** Records the outcome of a claimed flow. */
	finish(state: string, outcome: OAuthStateOutcome): Promise<void>;
}

/**
 * Where an app keeps what it needs between requests: exchanged Admin API tokens, and the single-use keys that
 * de-duplicate webhook deliveries. `memoryStorage()` keeps both in memory (development and tests); production needs
 * shared, durable storage that implements these interfaces.
 */
export interface AppStorage {
	/** Exchanged Admin API tokens, encrypted with the app's `TokenCipher`. */
	tokens: TokenRecordStore;
	/** Handled webhook deliveries. */
	nonces: NonceStore;
}

/** Encrypts tokens at rest. The context is bound into the ciphertext: a blob decrypts only with the same context. */
export interface TokenCipher {
	/** Encrypts `plaintext` bound to `context`. */
	encrypt(plaintext: string, context: Record<string, string>): Promise<string>;
	/**
	 * Decrypts a blob `encrypt` made with the same context. A blob that can never decrypt (damaged, another context
	 * or key) throws an error named `EnvelopeIntegrityError`; the token store then deletes it and exchanges again.
	 */
	decrypt(stored: string, context: Record<string, string>): Promise<string>;
}

/** A fresh data key: its plaintext for one encryption, and the same key encrypted by the master key, to store. */
export interface DataKey {
	/** The key itself; wiped after use. */
	plaintext: Uint8Array;
	/** The key encrypted by the master key, stored next to the value. */
	encrypted: Uint8Array;
}

/**
 * Where an `EnvelopeCipher`'s data keys come from. A data key encrypts one value with AES-256-GCM; the key itself is
 * stored next to the value, encrypted by the master key. The context is bound into both, so a blob copied onto
 * another record won't decrypt there. `LocalDataKeyProvider` wraps keys with a local key; a KMS can do it instead.
 */
export interface DataKeyProvider {
	/** A new data key bound to `context`. */
	generate(context: Record<string, string>): Promise<DataKey>;
	/** The plaintext of a stored data key, which decrypts only with the context it was generated for. */
	decrypt(encrypted: Uint8Array, context: Record<string, string>): Promise<Uint8Array>;
}
