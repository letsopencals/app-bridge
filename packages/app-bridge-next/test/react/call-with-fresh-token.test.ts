import { afterEach, describe, expect, it, vi } from 'vitest';
import { callWithFreshToken } from '../../src/internal/call-with-fresh-token';

const UNAUTHORIZED = { ok: false, error: 'unauthorized' } as const;

afterEach(() => vi.unstubAllGlobals());

function withBridge() {
	const refreshToken = vi.fn(async () => 'fresh');
	vi.stubGlobal('window', { __opencalsBridge: { refreshToken } });
	return refreshToken;
}

describe('calling an action with a fresh token (useOpencalsAction)', () => {
	it('answers the first result when the session was accepted, without asking for a token', async () => {
		const refreshToken = withBridge();
		const action = vi.fn(async () => ({ ok: true }));

		expect(await callWithFreshToken(action)).toEqual({ ok: true });
		expect(action).toHaveBeenCalledTimes(1);
		expect(refreshToken).not.toHaveBeenCalled();
	});

	it('on unauthorized gets a fresh token from the dashboard and calls once more', async () => {
		const refreshToken = withBridge();
		const action = vi.fn().mockResolvedValueOnce(UNAUTHORIZED).mockResolvedValueOnce('saved');

		expect(await callWithFreshToken(action)).toBe('saved');
		expect(refreshToken).toHaveBeenCalledTimes(1);
		expect(action).toHaveBeenCalledTimes(2);
	});

	it('answers a second refusal as it came, without a third call', async () => {
		withBridge();
		const action = vi.fn(async () => UNAUTHORIZED);

		expect(await callWithFreshToken(action)).toEqual(UNAUTHORIZED);
		expect(action).toHaveBeenCalledTimes(2);
	});
});
