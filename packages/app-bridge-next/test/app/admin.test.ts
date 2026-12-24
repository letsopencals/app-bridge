import type { SessionClaims } from '@opencals/app-bridge/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpencalsConfigError } from '../../src/app/errors';
import { createAdmin } from '../../src/internal/admin';
import { MemoryTokenRecordStore } from '../../src/storage/memory';
import { createTestTokens, sessionFromVerifiedClaims } from '../../src/testing';
import type { AdminToken, AppTokenStore, TokenResult } from '../../src/tokens/types';

const BASE = 'https://api.test/admin/2027-01';

function session(level: SessionClaims['lvl'] = 'manage') {
	return sessionFromVerifiedClaims(
		{
			iss: 'https://api.test',
			aud: 'c',
			sub: 'user-1',
			dest: 'store-1',
			lvl: level,
			sid: 's',
			jti: 'j',
			iat: 1,
			nbf: 1,
			exp: 2,
		},
		'session-token',
	);
}

/** A token store handing out `oca_1`, `oca_2`, ... and recording invalidations. */
function fakeTokens(results: Array<TokenResult | 'next'> = []) {
	let issued = 0;
	const invalidated: string[] = [];
	const next = (): TokenResult => {
		const scripted = results.shift();
		if (scripted && scripted !== 'next') return scripted;
		const accessToken = `oca_${++issued}`;
		const token: AdminToken = {
			kind: 'personal',
			accessToken,
			expiresAt: null,
			issuedAt: issued,
			invalidate: async () => {
				invalidated.push(accessToken);
			},
		};
		return { ok: true, token };
	};
	const tokens = {
		getMemberToken: vi.fn(async () => next()),
		getStoreToken: vi.fn(async () => next()),
	} as unknown as AppTokenStore;

	return { tokens, invalidated };
}

afterEach(() => vi.unstubAllGlobals());

/** The Admin API: answers each request with the next status, recording the Authorization header it got. */
function fakeApi(statuses: number[]) {
	const seen: string[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (request: Request) => {
			seen.push(request.headers.get('authorization') ?? '');
			const status = statuses.shift() ?? 200;
			return Response.json(status === 200 ? { data: { id: 'store-1' } } : { error: { code: 'unauthorized' } }, {
				status,
			});
		}),
	);
	return seen;
}

describe('admin', () => {
	it('exchanges nothing until a client is asked for, then reuses one client per kind', async () => {
		const { tokens } = fakeTokens();
		const admin = createAdmin({ session: session(), tokens, access: { personal: true }, baseUrl: () => BASE });

		expect(tokens.getMemberToken).not.toHaveBeenCalled();
		const first = await admin.member();
		const second = await admin.member();

		expect(first).toBe(second);
		expect(tokens.getMemberToken).toHaveBeenCalledTimes(1);
	});

	it('calls the Admin API with the token, and on a 401 forgets it, gets a fresh one and sends the request once more', async () => {
		const { tokens, invalidated } = fakeTokens();
		const seen = fakeApi([401, 200]);
		const member = await createAdmin({
			session: session(),
			tokens,
			access: { personal: true },
			baseUrl: () => BASE,
		}).member();

		if (!member.ok) throw new Error('no client');
		const { data } = await member.client.store.get();

		expect(data).toEqual({ data: { id: 'store-1' } });
		expect(seen).toEqual(['Bearer oca_1', 'Bearer oca_2']);
		expect(invalidated).toEqual(['oca_1']);

		await member.client.store.get();
		expect(seen.at(-1)).toBe('Bearer oca_2');
	});

	it('exchanges once for two requests refused at once, even when one 401 arrives after the other got a fresh token', async () => {
		let exchanges = 0;
		const tokens = createTestTokens({
			appHandle: 'test-app',
			records: new MemoryTokenRecordStore(),
			exchange: async () => ({ accessToken: `oca_${++exchanges}`, expiresIn: null, raw: {} }),
		});
		let firstRetried: () => void = () => undefined;
		const retried = new Promise<void>((resolve) => (firstRetried = resolve));
		let refusals = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (request: Request) => {
				if (request.headers.get('authorization') !== 'Bearer oca_1') {
					firstRetried();
					return Response.json({ data: { id: 'store-1' } });
				}

				// The second request's 401 comes back only after the first one was sent again with a fresh token.
				if (++refusals === 2) {
					await retried;
				}

				return Response.json({ error: { code: 'unauthorized' } }, { status: 401 });
			}),
		);
		const member = await createAdmin({
			session: session(),
			tokens,
			access: { personal: true },
			baseUrl: () => BASE,
		}).member();

		if (!member.ok) throw new Error('no client');
		await Promise.all([member.client.store.get(), member.client.store.get()]);

		expect(exchanges).toBe(2);
	});

	it('retries a 401 only once', async () => {
		const { tokens } = fakeTokens();
		const seen = fakeApi([401, 401]);
		const member = await createAdmin({
			session: session(),
			tokens,
			access: { personal: true },
			baseUrl: () => BASE,
		}).member();

		if (!member.ok) throw new Error('no client');
		await expect(member.client.store.get()).rejects.toMatchObject({ status: 401 });
		expect(seen).toHaveLength(2);
	});

	it('answers no access as a result, never a client', async () => {
		const { tokens } = fakeTokens([{ ok: false, reason: 'no_access', error: 'level_too_low' }]);
		const admin = createAdmin({
			session: session('personal'),
			tokens,
			access: { store: true },
			baseUrl: () => BASE,
		});

		expect(await admin.store()).toEqual({ ok: false, reason: 'no_access', error: 'level_too_low' });
	});

	it('refuses a kind of access the app config does not ask for, without exchanging', async () => {
		const { tokens } = fakeTokens();
		const admin = createAdmin({ session: session(), tokens, access: { personal: true }, baseUrl: () => BASE });

		await expect(admin.store()).rejects.toBeInstanceOf(OpencalsConfigError);
		expect(tokens.getStoreToken).not.toHaveBeenCalled();
	});
});
