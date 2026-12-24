import type { NonceStore } from '../types';

/** `NonceStore` in memory, for development and tests: keys are lost when the server stops. */
export class MemoryNonceStore implements NonceStore {
	private readonly expiries = new Map<string, number>();

	constructor(private readonly now: () => number = Date.now) {}

	/** Checks and records the key in one synchronous step, so of two claims at once exactly one wins. */
	async claim(key: string, ttlSeconds: number): Promise<boolean> {
		if (this.isLive(key)) {
			return false;
		}

		this.expiries.set(key, this.now() + ttlSeconds * 1000);
		return true;
	}

	async has(key: string): Promise<boolean> {
		return this.isLive(key);
	}

	async release(key: string): Promise<void> {
		this.expiries.delete(key);
	}

	private isLive(key: string): boolean {
		const expiry = this.expiries.get(key);

		return expiry !== undefined && expiry > this.now();
	}
}
