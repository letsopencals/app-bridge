import { describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { memoryStorage } from '../../src/storage/memory';
import { runAction, sessionFromVerifiedClaims } from '../../src/testing';

const member = sessionFromVerifiedClaims(
	{
		iss: 'https://api.test',
		aud: 'client-1',
		sub: 'user-1',
		dest: 'store-1',
		lvl: 'personal',
		sid: 'sid-1',
		jti: 'jti-1',
		iat: 1,
		nbf: 1,
		exp: 2,
	},
	'session-token',
);

const opencals = createOpencalsApp({ appHandle: 'test-app', access: { personal: true }, storage: memoryStorage() });

const rename = opencals.action(
	(input: unknown) => {
		if (typeof input !== 'string' || input === '') throw new Error('a name is needed');
		return input;
	},
	async ({ session }, name) => ({ ok: true as const, storeId: session.storeId, name }),
);

describe('runAction', () => {
	it('runs an action as the given session, with its input parsed as a client’s would be', async () => {
		expect(await runAction(rename, 'Front desk', { session: member })).toEqual({
			ok: true,
			storeId: 'store-1',
			name: 'Front desk',
		});
	});

	it('answers invalid_input for input the action’s parser refuses, without running it', async () => {
		const body = vi.fn();
		const action = opencals.action((input: unknown) => {
			if (input !== 'ok') throw new Error('no');
			return input;
		}, body);

		expect(await runAction(action, 'not ok', { session: member })).toEqual({ ok: false, error: 'invalid_input' });
		expect(body).not.toHaveBeenCalled();
	});

	it('runs an action without input', async () => {
		const whoAmI = opencals.action(async ({ session }) => session.userId);

		expect(await runAction(whoAmI, undefined, { session: member })).toBe('user-1');
	});
});
