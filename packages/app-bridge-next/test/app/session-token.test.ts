import { format, inspect } from 'node:util';
import type { SessionClaims } from '@opencals/app-bridge/server';
import { describe, expect, it, vi } from 'vitest';

const claims: SessionClaims = {
	iss: 'https://api.test',
	aud: 'client-1',
	sub: 'user-1',
	dest: 'store-1',
	lvl: 'manage',
	sid: 'sid-1',
	iat: 1_700_000_000,
	exp: 1_700_000_300,
	jti: 'jti-1',
} as SessionClaims;

describe('the session token kept on a session', () => {
	it('is read by another copy of the package, as another Next bundle has it', async () => {
		const pages = await import('../../src/internal/session');
		const session = pages.toSession(claims, 'session-token-1');

		vi.resetModules();
		const routeHandler = await import('../../src/internal/session');

		expect(routeHandler).not.toBe(pages);
		expect(routeHandler.subjectTokenOf(session)).toBe('session-token-1');
	});

	it('is exchanged by a token store from another copy of the package', async () => {
		const { sessionFromVerifiedClaims } = await import('../../src/testing/session-from-verified-claims');
		const session = sessionFromVerifiedClaims(claims, 'session-token-2');

		vi.resetModules();
		const { createTestTokens } = await import('../../src/testing/create-test-tokens');
		const { MemoryTokenRecordStore } = await import('../../src/storage/memory');
		const subjects: string[] = [];
		const tokens = createTestTokens({
			appHandle: 'test-app',
			records: new MemoryTokenRecordStore(),
			exchange: async ({ subjectToken }) => {
				subjects.push(subjectToken);
				return { accessToken: 'oca_1', expiresIn: null, raw: {} };
			},
		});

		const result = await tokens.getMemberToken(session);

		expect(result.ok).toBe(true);
		expect(subjects).toEqual(['session-token-2']);
	});

	it('never shows in JSON, util.inspect (hidden properties included), %o or a spread copy', async () => {
		const { toSession } = await import('../../src/internal/session');
		const session = toSession(claims, 'secret-session-token');

		expect(JSON.stringify(session)).not.toContain('secret-session-token');
		expect(inspect(session, { depth: 10 })).not.toContain('secret-session-token');
		expect(inspect(session, { depth: 10, showHidden: true })).not.toContain('secret-session-token');
		expect(format('%o', session)).not.toContain('secret-session-token');
		expect(JSON.stringify({ ...session })).not.toContain('secret-session-token');
		expect(Object.keys(session)).toEqual(['storeId', 'userId', 'level', 'sid', 'expiresAt', 'claims']);
	});
});
