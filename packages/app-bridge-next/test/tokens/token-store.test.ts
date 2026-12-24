import { TokenExchangeError, type SessionClaims } from '@opencals/app-bridge/server';
import { describe, expect, it, vi } from 'vitest';
import { createTokenStore, type TokenStoreOptions } from '../../src/internal/token-store';
import type { AppSession } from '../../src/session/types';
import { EnvelopeCipher, LocalDataKeyProvider } from '../../src/storage/envelope';
import { MemoryTokenRecordStore } from '../../src/storage/memory';
import { sessionFromVerifiedClaims } from '../../src/testing';
import { TokenExchangeRetryableError } from '../../src/tokens/errors';

const NOW = Date.UTC(2026, 11, 19, 12);

function session(overrides: Partial<SessionClaims> = {}, token = 'session-token'): AppSession {
	const iat = Math.floor(NOW / 1000);
	const claims: SessionClaims = {
		iss: 'https://api.test',
		aud: 'client-1',
		sub: 'user-1',
		dest: 'store-1',
		lvl: 'manage',
		sid: 'sid-1',
		jti: 'jti-1',
		iat,
		nbf: iat,
		exp: iat + 60,
		...overrides,
	};

	return sessionFromVerifiedClaims(claims, token);
}

type Exchange = NonNullable<TokenStoreOptions['exchange']>;

/** Records each encryption context the cipher asks for. */
class RecordingKeys extends LocalDataKeyProvider {
	readonly contexts: Record<string, string>[] = [];

	override async generate(context: Record<string, string>) {
		this.contexts.push(context);
		return super.generate(context);
	}

	override async decrypt(encrypted: Uint8Array, context: Record<string, string>) {
		this.contexts.push(context);
		return super.decrypt(encrypted, context);
	}
}

function setup(
	exchange: Exchange,
	shared: {
		records?: MemoryTokenRecordStore;
		keys?: LocalDataKeyProvider;
		app?: string;
		log?: TokenStoreOptions['log'];
	} = {},
) {
	const records = shared.records ?? new MemoryTokenRecordStore();
	const keys = shared.keys ?? new RecordingKeys();
	let now = NOW;
	const store = createTokenStore({
		records,
		cipher: new EnvelopeCipher(keys),
		app: shared.app ?? 'playground',
		tokenUrl: 'https://api.test/oauth/token',
		clientId: 'client-1',
		clientSecret: 'secret',
		now: () => now,
		exchange,
		log: shared.log,
	});

	return { store, records, keys, advance: (seconds: number) => (now += seconds * 1000) };
}

const issued = (accessToken: string, expiresIn: number | null = 3600) => ({ accessToken, expiresIn, raw: {} });

describe('token store', () => {
	it('exchanges on first use, then reuses the stored token without exchanging again', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca_member'));
		const { store } = setup(exchange);

		const first = await store.getMemberToken(session({}, 'subject-1'));
		const second = await store.getMemberToken(session({}, 'subject-2'));

		expect(first).toMatchObject({ ok: true, token: { accessToken: 'oca_member', kind: 'personal' } });
		expect(second).toMatchObject({ ok: true, token: { accessToken: 'oca_member' } });
		expect(exchange).toHaveBeenCalledTimes(1);
		expect(exchange).toHaveBeenCalledWith(
			expect.objectContaining({ subjectToken: 'subject-1', kind: 'personal', clientId: 'client-1' }),
		);
	});

	it('keys tokens by store and member only: blocks on different records and the full page share one exchange', async () => {
		const exchange = vi.fn<Exchange>(async (request) => issued(`oca_${request.kind}`));
		const { store, records } = setup(exchange);
		const block = (rid: string, token: string) =>
			session({ ext: { tgt: 'appointment.details.block', h: 'note-card', rid } }, token);
		const blocks = [
			block('6f1c2a5e-8d3b-4c7a-9e21-0b4d5f6a7c81', 'subject-a1'),
			block('0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d', 'subject-a2'),
		];

		const member = await Promise.all([...blocks, session({}, 'subject-page')].map((s) => store.getMemberToken(s)));
		await Promise.all(blocks.map((s) => store.getStoreToken(s)));

		expect(member.every((result) => result.ok && result.token.accessToken === 'oca_personal')).toBe(true);
		expect(exchange.mock.calls.map(([request]) => request.kind).sort()).toEqual(['personal', 'store']);
		expect([...records.rows.keys()].sort()).toEqual([
			'playground#member#store-1#user-1',
			'playground#store#store-1',
		]);
	});

	it('answers when the exchange that got the token started, the same for a reused token', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca_member', null));
		const { store, advance } = setup(exchange);
		const first = await store.getMemberToken(session());
		advance(30);
		const again = await store.getMemberToken(session());

		expect(first).toMatchObject({ ok: true, token: { issuedAt: NOW } });
		expect(again).toMatchObject({ ok: true, token: { issuedAt: NOW } });
	});

	it('stores only an encrypted blob', async () => {
		const { store, records } = setup(async () => issued('oca_secret_value'));

		await store.getMemberToken(session());

		const row = records.rows.get('playground#member#store-1#user-1');
		expect(row?.tokenEnc).toBeDefined();
		expect(JSON.stringify(row)).not.toContain('oca_secret_value');
	});

	it('encrypts and decrypts with the app in the context, which the KMS key policy requires', async () => {
		const { store, keys } = setup(async () => issued('oca'));

		await store.getMemberToken(session());
		await store.getStoreToken(session());
		await store.getMemberToken(session());

		const contexts = (keys as RecordingKeys).contexts;
		expect(contexts).toHaveLength(3);
		expect(contexts.every((context) => context.app === 'playground')).toBe(true);
	});

	it('keeps apps that share a table apart', async () => {
		const records = new MemoryTokenRecordStore();
		const keys = new LocalDataKeyProvider();
		const calendar = setup(async () => issued('oca_calendar'), { records, keys, app: 'calendar' });
		const meet = setup(async () => issued('oca_meet'), { records, keys, app: 'meet' });

		const fromCalendar = await calendar.store.getStoreToken(session());
		const fromMeet = await meet.store.getStoreToken(session());

		expect(fromCalendar.ok && fromCalendar.token.accessToken).toBe('oca_calendar');
		expect(fromMeet.ok && fromMeet.token.accessToken).toBe('oca_meet');
		expect([...records.rows.keys()].sort()).toEqual(['calendar#store#store-1', 'meet#store#store-1']);
	});

	it('deletes a stored token that will not decrypt and exchanges once, logging only the error name', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca_fresh', null));
		const log = vi.fn();
		const records = new MemoryTokenRecordStore();
		const { store } = setup(exchange, { records, log });
		const key = 'playground#member#store-1#user-1';
		await records.put(key, {
			tokenEnc: JSON.stringify({ v: 1, k: 'AAAA', d: 'AAAA' }),
			expiresAt: null,
			issuedAt: 0,
		});

		const result = await store.getMemberToken(session());

		expect(result.ok && result.token.accessToken).toBe('oca_fresh');
		expect(exchange).toHaveBeenCalledTimes(1);
		expect(log).toHaveBeenCalledWith(
			'token_unreadable',
			expect.objectContaining({ kind: 'personal', error: expect.any(String) }),
		);
		expect(JSON.stringify(log.mock.calls)).not.toContain('AAAA');

		await store.getMemberToken(session());
		expect(exchange).toHaveBeenCalledTimes(1);
	});

	it('uses the token from the later exchange when two servers exchange at once', async () => {
		const records = new MemoryTokenRecordStore();
		const keys = new LocalDataKeyProvider();
		let releaseEarlier: ((value: ReturnType<typeof issued>) => void) | null = null;
		const earlier = setup(() => new Promise((resolve) => (releaseEarlier = resolve)), { records, keys });
		const later = setup(async () => issued('oca_later', null), { records, keys });
		later.advance(1);

		const pending = earlier.store.getStoreToken(session());
		await vi.waitFor(() => expect(releaseEarlier).not.toBeNull());
		const fromLater = await later.store.getStoreToken(session());
		releaseEarlier!(issued('oca_earlier', null));
		const fromEarlier = await pending;

		expect(fromLater.ok && fromLater.token.accessToken).toBe('oca_later');
		expect(fromEarlier.ok && fromEarlier.token.accessToken).toBe('oca_later');
		const reread = await earlier.store.getStoreToken(session());
		expect(reread.ok && reread.token.accessToken).toBe('oca_later');
	});

	it('never deletes a newer token stored after the 401 was seen', async () => {
		/** Another server stores a newer token just before this one's delete reaches the table. */
		class RacingRecords extends MemoryTokenRecordStore {
			race = false;

			override async delete(key: string, tokenEnc?: string) {
				if (this.race) {
					this.rows.set(key, { tokenEnc: 'newer-blob', expiresAt: null, issuedAt: Number.MAX_SAFE_INTEGER });
				}
				return super.delete(key, tokenEnc);
			}
		}
		const records = new RacingRecords();
		const { store } = setup(async () => issued('oca', null), { records });
		const result = await store.getStoreToken(session());

		records.race = true;
		await (result.ok && result.token.invalidate());
		records.race = false;

		expect(records.rows.get('playground#store#store-1')?.tokenEnc).toBe('newer-blob');
	});

	it('rethrows a passing decrypt failure such as KMS throttling and keeps the row', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca', null));
		const keys = new RecordingKeys();
		const { store, records } = setup(exchange, { keys });
		await store.getMemberToken(session());
		const throttled = Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' });
		vi.spyOn(keys, 'decrypt').mockRejectedValueOnce(throttled);

		await expect(store.getMemberToken(session())).rejects.toBe(throttled);

		expect(records.rows.has('playground#member#store-1#user-1')).toBe(true);
		expect(exchange).toHaveBeenCalledTimes(1);
	});

	it('keeps its own fresh token when the later stored one is about to expire', async () => {
		const records = new MemoryTokenRecordStore();
		const keys = new LocalDataKeyProvider();
		let releaseEarlier: ((value: ReturnType<typeof issued>) => void) | null = null;
		const earlier = setup(() => new Promise((resolve) => (releaseEarlier = resolve)), { records, keys });
		const later = setup(async () => issued('oca_later_expiring', 30), { records, keys });
		later.advance(1);

		const pending = earlier.store.getStoreToken(session());
		await vi.waitFor(() => expect(releaseEarlier).not.toBeNull());
		await later.store.getStoreToken(session());
		releaseEarlier!(issued('oca_earlier', 3600));
		const fromEarlier = await pending;

		expect(fromEarlier.ok && fromEarlier.token.accessToken).toBe('oca_earlier');
	});

	it('keeps member tokens per store and member, and store tokens per store', async () => {
		let n = 0;
		const exchange = vi.fn<Exchange>(async (o) => issued(`${o.kind}-${++n}`));
		const { store } = setup(exchange);

		const alice = await store.getMemberToken(session({ sub: 'alice' }));
		const bob = await store.getMemberToken(session({ sub: 'bob' }));
		const storeA = await store.getStoreToken(session({ sub: 'alice' }));
		const storeB = await store.getStoreToken(session({ sub: 'bob' }));

		expect(alice.ok && alice.token.accessToken).toBe('personal-1');
		expect(bob.ok && bob.token.accessToken).toBe('personal-2');
		expect(storeA.ok && storeA.token.accessToken).toBe('store-3');
		expect(storeB.ok && storeB.token.accessToken).toBe('store-3');
	});

	it('exchanges again once the stored token is within a minute of expiring', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca', 600));
		const { store, advance } = setup(exchange);

		await store.getMemberToken(session());
		advance(530);
		await store.getMemberToken(session());
		expect(exchange).toHaveBeenCalledTimes(1);

		advance(20);
		await store.getMemberToken(session());
		expect(exchange).toHaveBeenCalledTimes(2);
	});

	it('reuses a token without a lifetime until the Admin API answers 401, then exchanges once more', async () => {
		let n = 0;
		const exchange = vi.fn<Exchange>(async () => issued(`oca-${++n}`, null));
		const { store, advance } = setup(exchange);
		const seen: string[] = [];

		await store.getStoreToken(session());
		advance(365 * 24 * 3600);

		const result = await store.withStoreToken(session(), async (token) => {
			seen.push(token);
			if (token === 'oca-1') {
				throw Object.assign(new Error('Unauthorized'), { status: 401 });
			}
			return 'listed';
		});

		expect(result).toEqual({ ok: true, value: 'listed' });
		expect(seen).toEqual(['oca-1', 'oca-2']);
		expect(exchange).toHaveBeenCalledTimes(2);

		await store.withStoreToken(session(), async (token) => seen.push(token));
		expect(seen.at(-1)).toBe('oca-2');
		expect(exchange).toHaveBeenCalledTimes(2);
	});

	it('retries a 401 only once and passes other errors through', async () => {
		const { store } = setup(async () => issued('oca', null));
		const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 });

		await expect(
			store.withMemberToken(session(), async () => {
				throw unauthorized;
			}),
		).rejects.toBe(unauthorized);

		const notFound = Object.assign(new Error('Not found'), { status: 404 });
		await expect(
			store.withMemberToken(session(), async () => {
				throw notFound;
			}),
		).rejects.toBe(notFound);
	});

	it('answers no access for invalid_grant and unauthorized_client, storing nothing', async () => {
		for (const error of ['invalid_grant', 'unauthorized_client'] as const) {
			const { store, records } = setup(async () => {
				throw new TokenExchangeError(400, error);
			});

			expect(await store.getMemberToken(session())).toEqual({ ok: false, reason: 'no_access', error });
			expect(records.rows.size).toBe(0);
		}
	});

	it('refuses a store token to a personal-level member without exchanging or reading a stored one', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca_store'));
		const { store } = setup(exchange);

		await store.getStoreToken(session({ lvl: 'manage' }));
		const personal = await store.getStoreToken(session({ lvl: 'personal', sub: 'user-2' }));

		expect(personal).toEqual({ ok: false, reason: 'no_access', error: 'level_too_low' });
		expect(exchange).toHaveBeenCalledTimes(1);
	});

	it('throws a retryable error for slow_down and passes other exchange errors through', async () => {
		const slow = setup(async () => {
			throw new TokenExchangeError(400, 'slow_down');
		});
		await expect(slow.store.getMemberToken(session())).rejects.toBeInstanceOf(TokenExchangeRetryableError);

		const badClient = new TokenExchangeError(401, 'invalid_client');
		const misconfigured = setup(async () => {
			throw badClient;
		});
		await expect(misconfigured.store.getMemberToken(session())).rejects.toBe(badClient);
	});

	it('shares one exchange between concurrent first uses', async () => {
		const exchange = vi.fn<Exchange>(async () => issued('oca'));
		const { store } = setup(exchange);

		await Promise.all([store.getMemberToken(session()), store.getMemberToken(session())]);

		expect(exchange).toHaveBeenCalledTimes(1);
	});
});
