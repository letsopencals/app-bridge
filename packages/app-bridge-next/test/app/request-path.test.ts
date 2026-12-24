import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { memoryStorage } from '../../src/storage/memory';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));

afterEach(() => vi.restoreAllMocks());

describe('a request in an app that never imports the testing entry', () => {
	it('reads no test session: neither authenticate nor action looks one up', async () => {
		const lookups = vi.spyOn(AsyncLocalStorage.prototype, 'getStore');
		const app = createOpencalsApp({ appHandle: 'test-app', access: {}, storage: memoryStorage() });

		expect(await app.authenticate.optional()).toBeNull();
		expect(await app.action(async () => 'ran')()).toEqual({ ok: false, error: 'unauthorized' });
		expect(lookups).not.toHaveBeenCalled();
	});
});
