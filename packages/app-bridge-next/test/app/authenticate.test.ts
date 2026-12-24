import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { ID_TOKEN_HEADER } from '../../src/internal/id-token-header';
import { subjectTokenOf } from '../../src/internal/session';
import { memoryStorage } from '../../src/storage/memory';
import { CLIENT_ID, ISSUER, TestIssuer } from '../support/session-tokens';

let requestHeaders = new Headers();

vi.mock('next/headers', () => ({ headers: async () => requestHeaders }));
vi.mock('next/navigation', () => ({
	unauthorized: () => {
		throw new Error('NEXT_HTTP_ERROR_FALLBACK;401');
	},
}));

const issuer = new TestIssuer();
const app = () =>
	createOpencalsApp({
		appHandle: 'test-app',
		apiUrl: 'https://api.test',
		dashboardUrl: 'https://app.opencals.test',
		clientId: CLIENT_ID,
		issuer: ISSUER,
		jwksUrl: issuer.jwksUrl,
		access: { personal: true },
		storage: memoryStorage(),
	});

/** The request as the proxy hands it on: a first document load carries `id_token` in the internal header. */
function firstLoad(token: string, headers: Record<string, string> = {}): Headers {
	return new Headers({ ...headers, [ID_TOKEN_HEADER]: token });
}

beforeAll(() => issuer.start());
afterAll(() => issuer.stop());

beforeEach(() => {
	requestHeaders = new Headers();
});

describe('authenticate.optional', () => {
	it('reads the session from the Bearer header the frame script adds', async () => {
		const token = issuer.token();
		requestHeaders = new Headers({ authorization: `Bearer ${token}` });

		const context = await app().authenticate.optional();

		expect(context?.session).toMatchObject({ storeId: 'store-1', userId: 'user-1', level: 'manage', sid: 'sid-1' });
		expect(subjectTokenOf(context!.session)).toBe(token);
	});

	it('reads the id_token the proxy handed on from the first document load', async () => {
		requestHeaders = firstLoad(issuer.token({ lvl: 'personal' }));

		const context = await app().authenticate.optional();

		expect(context?.session).toMatchObject({ storeId: 'store-1', level: 'personal' });
	});

	it('prefers the Bearer header over id_token', async () => {
		requestHeaders = firstLoad(issuer.token({ sub: 'from-query' }), {
			authorization: `Bearer ${issuer.token({ sub: 'from-header' })}`,
		});

		expect((await app().authenticate.optional())?.session.userId).toBe('from-header');
	});

	it('is null without a token, for a malformed Bearer header, and for a refused token', async () => {
		expect(await app().authenticate.optional()).toBeNull();

		requestHeaders = firstLoad(issuer.token(), { authorization: 'Bearer a b' });
		expect(await app().authenticate.optional()).toBeNull();

		for (const refused of [
			issuer.token({ aud: 'another-app' }),
			issuer.token({}, { typ: 'JWT' }),
			issuer.token({ exp: Math.floor(Date.now() / 1000) - 60 }),
		]) {
			requestHeaders = firstLoad(refused);
			expect(await app().authenticate.optional()).toBeNull();
		}
	});

	it('treats the empty internal header the proxy sets without an id_token as no token', async () => {
		requestHeaders = firstLoad('');
		expect(await app().authenticate.optional()).toBeNull();

		requestHeaders = firstLoad('', { authorization: `Bearer ${issuer.token()}` });
		expect((await app().authenticate.optional())?.session.userId).toBe('user-1');
	});

	it('ignores another authorization scheme and falls back to id_token', async () => {
		requestHeaders = firstLoad(issuer.token(), { authorization: 'Basic dXNlcjpwYXNz' });

		expect(await app().authenticate.optional()).not.toBeNull();
	});

	it("reads only the Bearer header with source 'bearer': the id_token the proxy handed on alone is refused", async () => {
		requestHeaders = firstLoad(issuer.token());
		expect(await app().authenticate.optional({ source: 'bearer' })).toBeNull();

		requestHeaders = firstLoad(issuer.token({ sub: 'from-query' }), {
			authorization: `Bearer ${issuer.token({ sub: 'from-header' })}`,
		});
		expect((await app().authenticate.optional({ source: 'bearer' }))?.session.userId).toBe('from-header');
	});

	it('never puts the session token on the session object', async () => {
		const token = issuer.token();
		requestHeaders = new Headers({ authorization: `Bearer ${token}` });

		expect(JSON.stringify((await app().authenticate.optional())?.session)).not.toContain(token);
	});
});

describe('authenticate', () => {
	it('answers the session and Admin API access when the request has a valid session', async () => {
		requestHeaders = new Headers({ authorization: `Bearer ${issuer.token()}` });

		const { session, admin } = await app().authenticate();

		expect(session.storeId).toBe('store-1');
		expect(typeof admin.member).toBe('function');
	});

	it("calls Next's unauthorized() without a session", async () => {
		await expect(app().authenticate()).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;401');

		requestHeaders = new Headers({ authorization: `Bearer ${issuer.token({ aud: 'another-app' })}` });
		await expect(app().authenticate()).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;401');
	});
});

describe('action', () => {
	it('runs the action with the verified session and its parsed input', async () => {
		requestHeaders = new Headers({ authorization: `Bearer ${issuer.token()}` });
		const action = app().action(
			(input) => input as { name: string },
			async ({ session }, input) => `${session.storeId}:${input.name}`,
		);

		expect(await action({ name: 'rule' })).toBe('store-1:rule');
	});

	it('answers unauthorized without a Bearer token or with a refused one, without running', async () => {
		const run = vi.fn(async () => 'ran');
		const action = app().action(run);

		expect(await action()).toEqual({ ok: false, error: 'unauthorized' });

		requestHeaders = new Headers({ authorization: `Bearer ${issuer.token({ iss: 'https://evil.test' })}` });
		expect(await action()).toEqual({ ok: false, error: 'unauthorized' });
		expect(run).not.toHaveBeenCalled();
	});

	it('never takes the token from the id_token the proxy handed on: actions read Bearer only', async () => {
		requestHeaders = firstLoad(issuer.token());

		expect(await app().action(async () => 'ran')()).toEqual({ ok: false, error: 'unauthorized' });
	});

	it('answers invalid_input when parse throws, without its message and without running', async () => {
		requestHeaders = new Headers({ authorization: `Bearer ${issuer.token()}` });
		const run = vi.fn(async () => 'ran');
		const action = app().action((input: unknown) => {
			if (typeof input !== 'string') {
				throw new Error('Expected a string, got secret-detail');
			}
			return input;
		}, run);

		const result = await action(42 as unknown as string);

		expect(result).toEqual({ ok: false, error: 'invalid_input' });
		expect(JSON.stringify(result)).not.toContain('secret-detail');
		expect(run).not.toHaveBeenCalled();
	});

	it('checks the session before the input: an unauthenticated caller learns nothing about validation', async () => {
		const parse = vi.fn(() => {
			throw new Error('bad');
		});

		expect(await app().action(parse, async () => 'ran')('x' as never)).toEqual({
			ok: false,
			error: 'unauthorized',
		});
		expect(parse).not.toHaveBeenCalled();
	});
});

describe('authentication without verification settings', () => {
	beforeEach(() => {
		vi.stubEnv('OPENCALS_API_URL', '');
		vi.stubEnv('OPENCALS_CLIENT_ID', '');
	});
	afterEach(() => vi.unstubAllEnvs());

	it('answers null for a request without a token instead of failing on the missing settings', async () => {
		const unconfigured = createOpencalsApp({ appHandle: 'test-app', access: {}, storage: memoryStorage() });

		expect(await unconfigured.authenticate.optional()).toBeNull();
	});

	it('still fails loudly when a token came and the settings are missing', async () => {
		const unconfigured = createOpencalsApp({ appHandle: 'test-app', access: {}, storage: memoryStorage() });
		requestHeaders = new Headers({ authorization: 'Bearer a.b.c' });

		await expect(unconfigured.authenticate.optional()).rejects.toThrow(/OPENCALS_API_URL/);
	});
});
