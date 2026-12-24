import type { TokenRecord, TokenRecordStore } from '../types';

/** `TokenRecordStore` in memory, for development and tests. Records are copied in and out. */
export class MemoryTokenRecordStore implements TokenRecordStore {
	/** The stored records by key; tests may read it. */
	readonly rows = new Map<string, TokenRecord>();

	async get(key: string): Promise<TokenRecord | null> {
		const row = this.rows.get(key);

		return row ? structuredClone(row) : null;
	}

	async put(key: string, record: TokenRecord): Promise<boolean> {
		const current = this.rows.get(key);

		if (current && current.issuedAt >= record.issuedAt) {
			return false;
		}

		this.rows.set(key, structuredClone(record));
		return true;
	}

	async delete(key: string, tokenEnc?: string): Promise<void> {
		if (tokenEnc === undefined || this.rows.get(key)?.tokenEnc === tokenEnc) {
			this.rows.delete(key);
		}
	}

	async deleteByPrefix(prefix: string): Promise<number> {
		const keys = [...this.rows.keys()].filter((key) => key.startsWith(prefix));

		for (const key of keys) {
			this.rows.delete(key);
		}

		return keys.length;
	}
}
