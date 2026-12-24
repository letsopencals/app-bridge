import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { OpencalsConfigError } from '../../src/app/errors';
import type { OpencalsAppConfig } from '../../src/app/types';
import { EnvelopeCipher, LocalDataKeyProvider } from '../../src/storage/envelope';
import { memoryStorage } from '../../src/storage/memory';
import { sessionFromVerifiedClaims } from '../../src/testing';

afterEach(() => vi.unstubAllEnvs());

const ENV = {
	OPENCALS_API_URL: 'https://api.test',
	OPENCALS_DASHBOARD_URL: 'https://app.opencals.com',
	OPENCALS_CLIENT_ID: 'client-1',
	OPENCALS_CLIENT_SECRET: 'secret-1',
	OPENCALS_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'),
};

function stubEnv(overrides: Partial<Record<keyof typeof ENV | 'NODE_ENV', string>> = {}): void {
	for (const [name, value] of Object.entries({ ...ENV, ...overrides })) {
		vi.stubEnv(name, value);
	}
}

function app(config: Partial<OpencalsAppConfig> = {}) {
	return createOpencalsApp({
		appHandle: 'test-app',
		access: { personal: true },
		storage: memoryStorage(),
		...config,
	});
}

const session = () =>
	sessionFromVerifiedClaims(
		{
			iss: 'https://api.test',
			aud: 'client-1',
			sub: 'user-1',
			dest: 'store-1',
			lvl: 'personal',
			sid: 's',
			jti: 'j',
			iat: 1,
			nbf: 1,
			exp: 2,
		},
		'session-token',
	);

/** The error a lazily read setting throws, or undefined. */
function thrown(run: () => unknown): OpencalsConfigError | undefined {
	try {
		run();
		return undefined;
	} catch (error) {
		return error as OpencalsConfigError;
	}
}

describe('createOpencalsApp configuration', () => {
	it('reads nothing when it is created, so importing the config module never fails a build', () => {
		stubEnv({ OPENCALS_API_URL: '', OPENCALS_CLIENT_ID: '' });

		expect(() => app()).not.toThrow();
	});

	it.each(['OPENCALS_API_URL', 'OPENCALS_CLIENT_ID'] as const)('names %s when it is missing', (variable) => {
		stubEnv({ [variable]: '' });

		const error = thrown(() => app().dashboardOrigin());

		expect(error).toBeInstanceOf(OpencalsConfigError);
		expect(error?.variable).toBe(variable);
		expect(error?.message).toContain(variable);
	});

	it('takes values from the config over the environment', () => {
		stubEnv({ OPENCALS_DASHBOARD_URL: 'https://wrong.example' });

		expect(app({ dashboardUrl: 'https://app.opencals.com/' }).dashboardOrigin()).toBe('https://app.opencals.com');
	});

	it('refuses an app handle that could not namespace token keys', () => {
		stubEnv();

		expect(() => app({ appHandle: 'My App#1' }).dashboardOrigin()).toThrow(/appHandle/);
	});

	it('has no localhost fallback for the dashboard, in production or development', () => {
		stubEnv({ OPENCALS_DASHBOARD_URL: '', NODE_ENV: 'development' });
		expect(thrown(() => app().dashboardOrigin())?.variable).toBe('OPENCALS_DASHBOARD_URL');

		stubEnv({ OPENCALS_DASHBOARD_URL: '', NODE_ENV: 'production' });

		expect(thrown(() => app().dashboardOrigin())?.variable).toBe('OPENCALS_DASHBOARD_URL');
	});

	it('needs the client secret and the token key only for token exchanges, and names each', async () => {
		stubEnv({ OPENCALS_CLIENT_SECRET: '' });
		expect(app().dashboardOrigin()).toBe('https://app.opencals.com');
		await expect(app().tokens.getMemberToken(session())).rejects.toMatchObject({
			variable: 'OPENCALS_CLIENT_SECRET',
		});

		stubEnv({ OPENCALS_TOKEN_KEY: '', NODE_ENV: 'production' });
		await expect(app().tokens.getMemberToken(session())).rejects.toMatchObject({ variable: 'OPENCALS_TOKEN_KEY' });

		stubEnv({ OPENCALS_TOKEN_KEY: 'too-short' });
		await expect(app().tokens.getMemberToken(session())).rejects.toMatchObject({ variable: 'OPENCALS_TOKEN_KEY' });
	});

	it('reads a failed setting again on the next use, so a fixed environment works without a restart', () => {
		stubEnv({ OPENCALS_API_URL: '' });
		const opencals = app();
		expect(() => opencals.dashboardOrigin()).toThrow(OpencalsConfigError);

		stubEnv();
		expect(opencals.dashboardOrigin()).toBe('https://app.opencals.com');
	});
});

describe('development without a token key', () => {
	it('uses one random key per server process, so every Next bundle reads the tokens another stored', async () => {
		stubEnv({ OPENCALS_TOKEN_KEY: '', NODE_ENV: 'development' });
		const fetchMock = vi.fn(async () =>
			Response.json({ access_token: 'oca_1', token_type: 'Bearer', expires_in: 3600 }),
		);
		vi.stubGlobal('fetch', fetchMock);
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const storage = memoryStorage();
		const member = session();

		const pages = await app({ storage }).tokens.getMemberToken(member);
		const routes = await app({ storage }).tokens.getMemberToken(member);

		expect(pages.ok && routes.ok && routes.token.accessToken).toBe('oca_1');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});
});

describe('secrets read by a function', () => {
	it('reads the client secret at the first exchange, once, and again after a read that failed', async () => {
		stubEnv({ OPENCALS_CLIENT_SECRET: '' });
		const exchanges: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				exchanges.push(new URLSearchParams(String(init.body)).get('client_secret') ?? '');
				return Response.json({ access_token: 'oca_1', token_type: 'Bearer', expires_in: 3600 });
			}),
		);
		const clientSecret = vi
			.fn<() => Promise<string>>()
			.mockRejectedValueOnce(new Error('secrets manager down'))
			.mockResolvedValue('from-secrets-manager');
		const opencals = app({ clientSecret });

		await expect(opencals.tokens.getMemberToken(session())).rejects.toThrow('secrets manager down');
		expect((await opencals.tokens.getMemberToken(session())).ok).toBe(true);
		await opencals.tokens.getStoreToken(sessionFromVerifiedClaims({ ...session().claims, lvl: 'store' }, 't2'));

		expect(clientSecret).toHaveBeenCalledTimes(2);
		expect(exchanges).toEqual(['from-secrets-manager', 'from-secrets-manager']);
		vi.unstubAllGlobals();
	});
});

describe('storage and cipher given as functions', () => {
	it('builds them at first use, once, so importing the config never needs their settings', async () => {
		stubEnv();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ access_token: 'oca_1', token_type: 'Bearer', expires_in: 3600 })),
		);
		const records = memoryStorage();
		const storage = vi.fn(() => records);
		const local = new EnvelopeCipher(new LocalDataKeyProvider(Buffer.alloc(32, 9)));
		const cipher = vi.fn(() => local);
		const opencals = app({ storage, cipher });

		expect(storage).not.toHaveBeenCalled();
		expect(cipher).not.toHaveBeenCalled();

		await opencals.tokens.getMemberToken(session());
		await opencals.tokens.forgetStore('store-1');

		expect(storage).toHaveBeenCalledTimes(1);
		expect(cipher).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});
});

describe('opencals.tokens.forgetStore', () => {
	it("deletes the store's member and store tokens, and no other store's", async () => {
		stubEnv();
		const storage = memoryStorage();
		const record = { tokenEnc: 'x', expiresAt: null, issuedAt: 1 };
		for (const key of [
			'test-app#member#store-1#user-1',
			'test-app#member#store-1#user-2',
			'test-app#store#store-1',
			'test-app#store#store-10',
			'test-app#member#store-10#user-1',
			'other-app#store#store-1',
		]) {
			await storage.tokens.put(key, record);
		}

		expect(await app({ storage }).tokens.forgetStore('store-1')).toBe(3);
		expect(await storage.tokens.get('test-app#store#store-10')).not.toBeNull();
		expect(await storage.tokens.get('test-app#member#store-10#user-1')).not.toBeNull();
		expect(await storage.tokens.get('other-app#store#store-1')).not.toBeNull();
	});
});
