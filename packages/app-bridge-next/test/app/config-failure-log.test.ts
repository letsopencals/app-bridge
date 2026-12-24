import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { memoryStorage } from '../../src/storage/memory';

afterEach(() => vi.unstubAllEnvs());

describe('a route whose configuration is missing a value', () => {
	it('answers 500 and logs which variable to set, never a value', async () => {
		vi.stubEnv('OPENCALS_WEBHOOK_SECRET', '');
		vi.stubEnv('OPENCALS_WEBHOOK_SECRET_PREVIOUS', '');
		const log = vi.fn();
		const opencals = createOpencalsApp({ appHandle: 'test-app', access: {}, storage: memoryStorage(), log });
		const route = opencals.webhooks(async () => undefined);

		const response = await route(new Request('https://app.test/api/webhooks', { method: 'POST', body: '{}' }));

		expect(response.status).toBe(500);
		expect(log).toHaveBeenCalledWith('error', 'webhook_failed', {
			error: 'OpencalsConfigError',
			variable: 'OPENCALS_WEBHOOK_SECRET',
		});
	});
});
