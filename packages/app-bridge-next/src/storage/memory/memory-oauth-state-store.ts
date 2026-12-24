import { sha256Base64Url } from '../../internal/signing';
import type { OAuthStateBinding, OAuthStateOutcome, OAuthStateRecord, OAuthStateStore } from '../types';

/** `OAuthStateStore` in memory, for development and tests. Rows are keyed by the state's hash, as a real store's are. */
export class MemoryOAuthStateStore implements OAuthStateStore {
	/** The stored flows by state hash; tests may read it. */
	readonly rows = new Map<string, OAuthStateRecord>();

	constructor(private readonly now: () => number = Date.now) {}

	async create(
		state: string,
		binding: OAuthStateBinding,
		ttlSeconds: number,
		popupSecretHash?: string,
	): Promise<void> {
		const key = sha256Base64Url(state);

		if (this.rows.has(key)) {
			throw new Error('OAuth state already exists');
		}

		this.rows.set(key, {
			...binding,
			status: 'pending',
			expiresAt: this.nowSeconds() + ttlSeconds,
			...(popupSecretHash ? { popupSecretHash } : {}),
		});
	}

	async get(state: string): Promise<OAuthStateRecord | null> {
		const row = this.rows.get(sha256Base64Url(state));

		return row && row.expiresAt > this.nowSeconds() ? structuredClone(row) : null;
	}

	async bindBrowser(state: string, browserHash: string): Promise<boolean> {
		const row = await this.get(state);

		if (!row || row.status !== 'pending' || row.browserHash !== undefined) {
			return false;
		}

		this.rows.set(sha256Base64Url(state), { ...row, browserHash });
		return true;
	}

	async claim(state: string): Promise<OAuthStateRecord | null> {
		const row = await this.get(state);

		if (!row || row.status !== 'pending') {
			return null;
		}

		const claimed: OAuthStateRecord = { ...row, status: 'completing' };
		this.rows.set(sha256Base64Url(state), claimed);

		return structuredClone(claimed);
	}

	async finish(state: string, outcome: OAuthStateOutcome): Promise<void> {
		const key = sha256Base64Url(state);
		const row = this.rows.get(key);

		if (row) {
			this.rows.set(key, {
				...row,
				status: outcome.status,
				...(outcome.reason ? { reason: outcome.reason } : {}),
			});
		}
	}

	private nowSeconds(): number {
		return Math.floor(this.now() / 1000);
	}
}
