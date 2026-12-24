import { afterEach, describe, expect, it, vi } from 'vitest';

/** A fresh copy of the module, as each Next bundle loads its own. */
async function loadCopy() {
	vi.resetModules();
	return import('../../src/storage/memory/memory-storage');
}

describe('memoryStorage', () => {
	it('answers one storage per key across copies of the module, as Next bundles load it', async () => {
		const pages = (await loadCopy()).memoryStorage({ key: 'shared-app' });
		const routes = (await loadCopy()).memoryStorage({ key: 'shared-app' });

		await pages.nonces.claim('delivery-1', 60);

		expect(routes).toBe(pages);
		expect(await routes.nonces.has('delivery-1')).toBe(true);
	});

	it('keeps other keys apart, and makes a new storage on every call without a key', async () => {
		const { memoryStorage } = await loadCopy();

		expect(memoryStorage({ key: 'app-a' })).not.toBe(memoryStorage({ key: 'app-b' }));
		expect(memoryStorage()).not.toBe(memoryStorage());
	});
});

describe('memoryStorage in production', () => {
	const WARNED = Symbol.for('@opencals/app-bridge-next/memory-storage-warned');

	afterEach(() => {
		delete (globalThis as { [WARNED]?: boolean })[WARNED];
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});

	it('warns once per server, naming no value, and not outside production', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const { memoryStorage } = await loadCopy();

		vi.stubEnv('NODE_ENV', 'development');
		memoryStorage();
		expect(warn).not.toHaveBeenCalled();

		vi.stubEnv('NODE_ENV', 'production');
		memoryStorage();
		(await loadCopy()).memoryStorage({ key: 'app' });

		expect(warn).toHaveBeenCalledTimes(1);
		expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({
			level: 'warn',
			message: 'memory_storage_in_production',
		});
	});
});
