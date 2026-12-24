import { describe, expect, it } from 'vitest';
import { MemoryNonceStore } from '../../src/storage/memory/memory-nonce-store';

describe('MemoryNonceStore', () => {
	it('lets exactly one of two claims made at once win', async () => {
		const nonces = new MemoryNonceStore();

		const claims = await Promise.all([nonces.claim('mint#store-1', 30), nonces.claim('mint#store-1', 30)]);

		expect(claims.filter(Boolean)).toHaveLength(1);
	});

	it('lets a key be claimed again once it expired or was released', async () => {
		let now = 0;
		const nonces = new MemoryNonceStore(() => now);
		await nonces.claim('a', 30);
		await nonces.claim('b', 30);

		now = 10_000;
		await nonces.release('b');
		expect(await nonces.claim('a', 30)).toBe(false);
		expect(await nonces.claim('b', 30)).toBe(true);

		now = 30_000;
		expect(await nonces.claim('a', 30)).toBe(true);
	});
});
