import { TokenExchangeError } from '@opencals/app-bridge/server';
import { describe, expect, it } from 'vitest';
import { MemoryTokenRecordStore } from '../../src/storage/memory';
import { createTestTokens, memberTokenKey, sessionFromVerifiedClaims, storeTokenKey } from '../../src/testing';

function session(subjectToken: string, userId = 'user-1') {
	return sessionFromVerifiedClaims(
		{
			iss: 'https://api.test',
			aud: 'client-1',
			sub: userId,
			dest: 'store-1',
			lvl: 'manage',
			sid: 'sid-1',
			jti: subjectToken,
			iat: 1,
			nbf: 1,
			exp: 2,
		},
		subjectToken,
	);
}

describe('createTestTokens', () => {
	it('exchanges the session token through the scripted exchange once, then reuses the stored token', async () => {
		const records = new MemoryTokenRecordStore();
		const subjects: string[] = [];
		const tokens = createTestTokens({
			appHandle: 'test-app',
			records,
			exchange: async ({ subjectToken }) => {
				subjects.push(subjectToken);
				return { accessToken: `oca_${subjects.length}`, expiresIn: null, raw: {} };
			},
		});
		const member = session('session-a');

		const first = await tokens.getMemberToken(member);
		const second = await tokens.getMemberToken(member);

		expect(first.ok && first.token.accessToken).toBe('oca_1');
		expect(second.ok && second.token.accessToken).toBe('oca_1');
		expect(subjects).toEqual(['session-a']);
		expect(await records.get(memberTokenKey('test-app', 'store-1', 'user-1'))).not.toBeNull();
	});

	it('answers no access for a refused exchange', async () => {
		const tokens = createTestTokens({
			appHandle: 'test-app',
			records: new MemoryTokenRecordStore(),
			exchange: async () => {
				throw new TokenExchangeError(400, 'invalid_grant', undefined);
			},
		});

		expect(await tokens.getMemberToken(session('session-a'))).toEqual({
			ok: false,
			reason: 'no_access',
			error: 'invalid_grant',
		});
	});

	it('stamps each exchange with the given clock, which decides which of two servers keeps its token', async () => {
		const records = new MemoryTokenRecordStore();
		const tokens = createTestTokens({
			appHandle: 'test-app',
			records,
			now: () => 5_000,
			exchange: async () => ({ accessToken: 'oca_1', expiresIn: null, raw: {} }),
		});

		await tokens.getMemberToken(session('session-a'));

		expect((await records.get(memberTokenKey('test-app', 'store-1', 'user-1')))?.issuedAt).toBe(5_000);
	});

	it('forgets every token of one store and answers how many', async () => {
		const records = new MemoryTokenRecordStore();
		const record = { tokenEnc: 'blob', expiresAt: null, issuedAt: 1 };
		await records.put(memberTokenKey('test-app', 'store-1', 'user-1'), record);
		await records.put(storeTokenKey('test-app', 'store-1'), record);
		await records.put(memberTokenKey('test-app', 'store-2', 'user-1'), record);
		const tokens = createTestTokens({
			appHandle: 'test-app',
			records,
			exchange: async () => ({ accessToken: 'x', expiresIn: null, raw: {} }),
		});

		expect(await tokens.forgetStore('store-1')).toBe(2);
		expect([...records.rows.keys()]).toEqual([memberTokenKey('test-app', 'store-2', 'user-1')]);
	});
});
