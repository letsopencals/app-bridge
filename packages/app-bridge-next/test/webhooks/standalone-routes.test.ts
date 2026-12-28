import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MemoryNonceStore } from '../../src/storage/memory';
import { complianceRoute, webhookRoute } from '../../src/webhooks';

const SECRET = 'webhook-secret';

function post(topic: string, data: unknown, secret = SECRET): Request {
	const body = JSON.stringify({ id: 'event-1', topic, storeId: 'store-1', data });

	return new Request('https://app.opencals.com/hook', {
		method: 'POST',
		body,
		headers: { 'x-opencals-hmac-sha256': createHmac('sha256', secret).update(body).digest('base64') },
	});
}

function options() {
	const nonces = new MemoryNonceStore();

	return { secrets: async () => [SECRET], nonces: () => nonces, log: () => {} };
}

describe('the webhook routes without Next.js', () => {
	it('verify, run the topic’s handler once and acknowledge a repeat', async () => {
		const handled: unknown[] = [];
		const route = webhookRoute(
			{ 'app/connection_revoked': async (payload) => void handled.push(payload.data) },
			options(),
		);
		const data = { connectionId: 'c', userId: 'u', connectionVersion: 1, reason: 'disconnected' };

		expect((await route(post('app/connection_revoked', data))).status).toBe(200);
		expect((await route(post('app/connection_revoked', data))).status).toBe(200);
		expect(handled).toEqual([data]);
	});

	it('refuse a body signed with another secret before the handler runs', async () => {
		const route = complianceRoute(async () => {
			throw new Error('not reached');
		}, options());

		expect((await route(post('shop/redact', { store: { id: 'store-1' } }, 'other'))).status).toBe(401);
	});
});
