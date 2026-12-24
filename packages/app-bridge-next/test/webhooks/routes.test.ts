import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import type { OpencalsLogger, SecretSource } from '../../src/app/types';
import type { NonceStore } from '../../src/storage/types';
import { MemoryNonceStore, MemoryTokenRecordStore } from '../../src/storage/memory';
import type { ComplianceHandler, WebhookHandler, WebhookHandlers } from '../../src/webhooks/types';

const APP = 'https://calendar.apps.opencals.com';
const WEBHOOK_SECRET = 'webhook-signing-secret';
const NOW = Date.UTC(2026, 11, 19, 12);

/** A nonce store that records every call, to prove a refused request never reached storage. */
class RecordingNonceStore extends MemoryNonceStore {
	readonly calls: string[] = [];

	constructor() {
		super(() => NOW);
	}

	override async claim(key: string, ttlSeconds: number): Promise<boolean> {
		this.calls.push(`claim:${key}`);
		return super.claim(key, ttlSeconds);
	}

	override async has(key: string): Promise<boolean> {
		this.calls.push(`has:${key}`);
		return super.has(key);
	}
}

interface RouteOptions {
	secrets?: SecretSource<readonly string[]>;
	nonces: NonceStore;
	log?: OpencalsLogger;
}

/** An app whose webhook secrets and nonce store are the test's. */
function appWith(options: RouteOptions) {
	return createOpencalsApp({
		appHandle: 'test-app',
		access: {},
		storage: { tokens: new MemoryTokenRecordStore(), nonces: options.nonces },
		...(options.secrets ? { webhookSecrets: options.secrets } : {}),
		...(options.log ? { log: options.log } : {}),
	});
}

function webhookRoute(options: RouteOptions & { handle: WebhookHandler | WebhookHandlers }) {
	return appWith(options).webhooks(options.handle);
}

function complianceRoute(options: RouteOptions & { handle: ComplianceHandler }) {
	return appWith(options).compliance(options.handle);
}

function signedWebhook(raw: string, options: { secret?: string; path?: string } = {}): Request {
	const signature = createHmac('sha256', options.secret ?? WEBHOOK_SECRET)
		.update(raw)
		.digest('base64');

	return new Request(`${APP}${options.path ?? '/api/webhooks'}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-opencals-hmac-sha256': signature },
		body: raw,
	});
}

function payload(topic: string, data: unknown = { store: { id: 'store-1' } }): string {
	return JSON.stringify({ id: 'evt-1', topic, storeId: 'store-1', createdAt: '2026-12-19T12:00:00Z', data });
}

afterEach(() => vi.unstubAllEnvs());

describe('opencals.webhooks', () => {
	it('answers 401 for a bad signature before parsing the body or touching storage', async () => {
		const nonces = new RecordingNonceStore();
		const handle = vi.fn();
		const route = webhookRoute({ secrets: [WEBHOOK_SECRET], nonces, handle });

		const response = await route(signedWebhook('{ not json', { secret: 'someone-else' }));

		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: 'invalid_signature' });
		expect(handle).not.toHaveBeenCalled();
		expect(nonces.calls).toEqual([]);
	});

	it('answers 413 for a body over 1 MB, declared or streamed, before checking it or touching storage', async () => {
		const nonces = new RecordingNonceStore();
		const handle = vi.fn();
		const route = webhookRoute({ secrets: [WEBHOOK_SECRET], nonces, handle });
		const large = payload('test/ping', { padding: 'x'.repeat(1024 * 1024) });
		const streamed = new Request(`${APP}/api/webhooks`, {
			method: 'POST',
			headers: signedWebhook(large).headers,
			body: new Blob([large]).stream(),
			duplex: 'half',
		} as RequestInit);

		const small = payload('test/ping');
		const declared = new Request(`${APP}/api/webhooks`, {
			method: 'POST',
			headers: { ...Object.fromEntries(signedWebhook(small).headers), 'content-length': String(2 * 1024 * 1024) },
			body: small,
		});

		for (const request of [signedWebhook(large), streamed, declared]) {
			const response = await route(request);
			expect(response.status).toBe(413);
			expect(await response.json()).toEqual({ error: 'payload_too_large' });
		}

		expect(handle).not.toHaveBeenCalled();
		expect(nonces.calls).toEqual([]);
	});

	it('answers 413 on the compliance URL too', async () => {
		const handle = vi.fn();
		const route = complianceRoute({ secrets: [WEBHOOK_SECRET], nonces: new RecordingNonceStore(), handle });
		const large = payload('shop/redact', { padding: 'x'.repeat(1024 * 1024) });

		expect((await route(signedWebhook(large, { path: '/api/compliance' }))).status).toBe(413);
		expect(handle).not.toHaveBeenCalled();
	});

	it('answers 401 for a request without a signature header', async () => {
		const handle = vi.fn();
		const route = webhookRoute({ secrets: [WEBHOOK_SECRET], nonces: new RecordingNonceStore(), handle });
		const request = new Request(`${APP}/api/webhooks`, { method: 'POST', body: payload('test/ping') });

		expect((await route(request)).status).toBe(401);
		expect(handle).not.toHaveBeenCalled();
	});

	it('verifies the raw bytes: a re-serialized body no longer matches', async () => {
		const handle = vi.fn();
		const route = webhookRoute({ secrets: [WEBHOOK_SECRET], nonces: new RecordingNonceStore(), handle });
		const raw = payload('test/ping').replace('{', '{ ');
		const signed = signedWebhook(raw);
		const reserialized = new Request(signed.url, {
			method: 'POST',
			headers: signed.headers,
			body: JSON.stringify(JSON.parse(raw)),
		});

		expect((await route(reserialized)).status).toBe(401);
		expect((await route(signedWebhook(raw))).status).toBe(200);
		expect(handle).toHaveBeenCalledTimes(1);
	});

	it('runs the handler once per delivery and acknowledges a retry as a duplicate', async () => {
		const handle = vi.fn(async () => undefined);
		const route = webhookRoute({ secrets: [WEBHOOK_SECRET], nonces: new RecordingNonceStore(), handle });
		const raw = payload('appointments/confirmed');

		expect(await (await route(signedWebhook(raw))).json()).toEqual({ ok: true });
		expect(await (await route(signedWebhook(raw))).json()).toEqual({ ok: true, duplicate: true });
		expect(handle).toHaveBeenCalledTimes(1);
	});

	it('reads the signing secrets once, at the first delivery, and retries a read that failed', async () => {
		vi.stubEnv('OPENCALS_WEBHOOK_SECRET', '');
		const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const handle = vi.fn(async () => undefined);
		const route = webhookRoute({ nonces: new RecordingNonceStore(), handle });

		const failed = await route(signedWebhook(payload('test/ping')));
		expect(failed.status).toBe(500);
		expect(await failed.json()).toEqual({ error: 'temporarily_unavailable' });
		expect(errors.mock.calls[0]?.[0]).toContain('OpencalsConfigError');

		vi.stubEnv('OPENCALS_WEBHOOK_SECRET', WEBHOOK_SECRET);
		expect((await route(signedWebhook(payload('test/ping')))).status).toBe(200);
		// Read once: a secret changed after the first successful read is not picked up.
		vi.stubEnv('OPENCALS_WEBHOOK_SECRET', 'changed-later');
		expect((await route(signedWebhook(payload('appointments/confirmed')))).status).toBe(200);
		expect(handle).toHaveBeenCalledTimes(2);
		errors.mockRestore();
	});

	it('answers 500 and logs the error name and the variable to set, never a value, when no signing secret is configured', async () => {
		const log = vi.fn();
		const route = webhookRoute({ secrets: [''], nonces: new RecordingNonceStore(), handle: vi.fn(), log });

		expect((await route(signedWebhook(payload('test/ping')))).status).toBe(500);
		expect(log).toHaveBeenCalledWith('error', 'webhook_failed', {
			error: 'OpencalsConfigError',
			variable: 'OPENCALS_WEBHOOK_SECRET',
		});
	});
});

describe('opencals.compliance', () => {
	it('answers 401 for a bad signature before parsing', async () => {
		const nonces = new RecordingNonceStore();
		const handle = vi.fn();
		const route = complianceRoute({ secrets: [WEBHOOK_SECRET], nonces, handle });

		expect((await route(signedWebhook('not json', { secret: 'wrong', path: '/api/compliance' }))).status).toBe(401);
		expect(handle).not.toHaveBeenCalled();
		expect(nonces.calls).toEqual([]);
	});

	it('passes the redact topics to the handler', async () => {
		const handle = vi.fn(async () => undefined);
		const route = complianceRoute({ secrets: [WEBHOOK_SECRET], nonces: new RecordingNonceStore(), handle });

		expect((await route(signedWebhook(payload('shop/redact'), { path: '/api/compliance' }))).status).toBe(200);
		expect(handle).toHaveBeenCalledWith(
			expect.objectContaining({ topic: 'shop/redact' }),
			expect.objectContaining({ storeId: 'store-1' }),
		);
	});

	it('acknowledges another topic without calling the handler', async () => {
		const handle = vi.fn();
		const log = vi.fn();
		const route = complianceRoute({ secrets: [WEBHOOK_SECRET], nonces: new RecordingNonceStore(), handle, log });

		expect((await route(signedWebhook(payload('appointments/confirmed')))).status).toBe(200);
		expect(handle).not.toHaveBeenCalled();
		expect(log).toHaveBeenCalledWith('error', 'compliance_unexpected_topic', { topic: 'appointments/confirmed' });
	});

	it('answers 500 when erasure fails, so Opencals retries', async () => {
		const route = complianceRoute({
			secrets: [WEBHOOK_SECRET],
			nonces: new RecordingNonceStore(),
			handle: async () => {
				throw new Error('dynamo down');
			},
		});
		const raw = payload('customers/redact');

		expect((await route(signedWebhook(raw))).status).toBe(500);
	});
});

describe('opencals.webhooks with secrets read by a function', () => {
	it('reads them at the first delivery and keeps them', async () => {
		const secrets = vi.fn(async () => [WEBHOOK_SECRET]);
		const handle = vi.fn(async () => undefined);
		const route = webhookRoute({ secrets, nonces: new RecordingNonceStore(), handle });

		expect(secrets).not.toHaveBeenCalled();
		expect((await route(signedWebhook(payload('test/ping')))).status).toBe(200);
		expect((await route(signedWebhook(payload('appointments/confirmed')))).status).toBe(200);
		expect(secrets).toHaveBeenCalledTimes(1);
	});
});

describe('opencals.webhooks with handlers by topic', () => {
	it("runs the topic's handler, and acknowledges and logs a topic without one", async () => {
		const confirmed = vi.fn(async () => undefined);
		const log = vi.fn();
		const route = webhookRoute({
			secrets: [WEBHOOK_SECRET],
			nonces: new RecordingNonceStore(),
			handle: { 'appointments/confirmed': confirmed },
			log,
		});

		expect((await route(signedWebhook(payload('appointments/confirmed')))).status).toBe(200);
		expect(confirmed).toHaveBeenCalledWith(
			expect.objectContaining({ topic: 'appointments/confirmed' }),
			expect.objectContaining({ storeId: 'store-1' }),
		);

		expect((await route(signedWebhook(payload('test/ping')))).status).toBe(200);
		expect(log).toHaveBeenCalledWith('warn', 'webhook_unhandled_topic', { topic: 'test/ping' });
	});

	it('accepts a delivery signed with the previous secret while rotating', async () => {
		const handle = vi.fn(async () => undefined);
		const route = webhookRoute({
			secrets: ['new-secret', WEBHOOK_SECRET],
			nonces: new RecordingNonceStore(),
			handle,
		});

		expect((await route(signedWebhook(payload('test/ping')))).status).toBe(200);
		expect(handle).toHaveBeenCalledTimes(1);
	});
});
