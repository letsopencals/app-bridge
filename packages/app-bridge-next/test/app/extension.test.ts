import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { ID_TOKEN_HEADER } from '../../src/internal/id-token-header';
import { memoryStorage } from '../../src/storage/memory';
import { runAction, sessionFromVerifiedClaims } from '../../src/testing';
import { CLIENT_ID, ISSUER, TestIssuer } from '../support/session-tokens';

let requestHeaders = new Headers();

vi.mock('next/headers', () => ({ headers: async () => requestHeaders }));
vi.mock('next/navigation', () => ({
	unauthorized: () => {
		throw new Error('NEXT_HTTP_ERROR_FALLBACK;401');
	},
}));

const BOOKED = '6f1c2a5e-8d3b-4c7a-9e21-0b4d5f6a7c81';
const OTHER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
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

/** A session token minted for an extension frame, bound to one record. */
function extensionToken(tgt = 'appointment.details.block', rid = BOOKED, claims: Record<string, unknown> = {}) {
	return issuer.token({ ext: { tgt, h: 'note-card', rid }, ...claims });
}

const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` });

beforeAll(() => issuer.start());
afterAll(() => issuer.stop());

beforeEach(() => {
	requestHeaders = new Headers();
});

describe('authenticate.extension', () => {
	it('answers the record from the token, the extension and Admin API access for a token of that target', async () => {
		requestHeaders = new Headers({ [ID_TOKEN_HEADER]: extensionToken() });

		const auth = await app().authenticate.extension('appointment.details.block');

		expect(auth.ok).toBe(true);
		if (!auth.ok) return;
		expect(auth.extension).toEqual({
			target: 'appointment.details.block',
			handle: 'note-card',
			selected: { id: BOOKED },
		});
		expect(auth.session).toMatchObject({ storeId: 'store-1', userId: 'user-1' });
		expect(typeof auth.admin.member).toBe('function');
	});

	it('refuses an expired token, another audience, another target and a full-page token', async () => {
		const refused = [
			extensionToken('appointment.details.block', BOOKED, { exp: Math.floor(Date.now() / 1000) - 60 }),
			extensionToken('appointment.details.block', BOOKED, { aud: 'another-app' }),
			extensionToken('order.details.block'),
			extensionToken('appointment.details.action'),
			issuer.token(),
		];

		for (const token of refused) {
			requestHeaders = bearer(token);
			expect(await app().authenticate.extension('appointment.details.block')).toEqual({
				ok: false,
				reason: 'refused',
			});
		}
	});

	it('tells a request without any token (a frame reloaded on its own) from a refused one', async () => {
		for (const headers of [new Headers(), new Headers({ [ID_TOKEN_HEADER]: '' })]) {
			requestHeaders = headers;
			expect(await app().authenticate.extension('appointment.details.block')).toEqual({
				ok: false,
				reason: 'missing',
			});
		}

		requestHeaders = new Headers({ [ID_TOKEN_HEADER]: issuer.token() });
		expect(await app().authenticate.extension('appointment.details.block')).toEqual({
			ok: false,
			reason: 'refused',
		});
	});

	it('refuses a token whose extension claim is malformed rather than treating it as a full-page token', async () => {
		for (const ext of [
			{ tgt: 'appointment.details.block', h: 'note-card' },
			{ tgt: 'x', h: 'note-card', rid: BOOKED },
		]) {
			requestHeaders = bearer(issuer.token({ ext }));

			expect(await app().authenticate.extension('appointment.details.block')).toEqual({
				ok: false,
				reason: 'refused',
			});
			expect(await app().authenticate.optional()).toBeNull();
		}
	});

	it('takes the record only from the token, whatever else the request carries', async () => {
		requestHeaders = new Headers({
			authorization: `Bearer ${extensionToken('appointment.details.block', BOOKED)}`,
			'x-resource-id': OTHER,
			referer: `https://app.test/extensions/note?resourceId=${OTHER}`,
		});

		const auth = await app().authenticate.extension('appointment.details.block');

		expect(auth.ok && auth.extension.selected.id).toBe(BOOKED);
	});

	it("reads only the Bearer header with source 'bearer'", async () => {
		requestHeaders = new Headers({ [ID_TOKEN_HEADER]: extensionToken() });

		expect(await app().authenticate.extension('appointment.details.block', { source: 'bearer' })).toEqual({
			ok: false,
			reason: 'missing',
		});
	});
});

describe('full-page helpers and extension tokens', () => {
	it('optional() answers null for an extension token, on a first load and as a Bearer token', async () => {
		requestHeaders = new Headers({ [ID_TOKEN_HEADER]: extensionToken() });
		expect(await app().authenticate.optional()).toBeNull();

		requestHeaders = bearer(extensionToken('customer.details.action'));
		expect(await app().authenticate.optional()).toBeNull();
		expect(await app().authenticate.optional({ source: 'bearer' })).toBeNull();
	});

	it("authenticate() calls Next's unauthorized() for an extension token", async () => {
		requestHeaders = bearer(extensionToken());

		await expect(app().authenticate()).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;401');
	});

	it('a full-page token still opens full pages', async () => {
		requestHeaders = bearer(issuer.token());

		expect(await app().authenticate.optional()).not.toBeNull();
	});
});

describe('action and extension tokens', () => {
	it('a plain action answers unauthorized for an extension token and never runs', async () => {
		requestHeaders = bearer(extensionToken());
		const run = vi.fn(async () => 'ran');
		const parse = vi.fn((input: unknown) => input);

		expect(await app().action(run)()).toEqual({ ok: false, error: 'unauthorized' });
		expect(await app().action(parse, run)({})).toEqual({ ok: false, error: 'unauthorized' });
		expect(run).not.toHaveBeenCalled();
		expect(parse).not.toHaveBeenCalled();
	});
});

describe('action.extension', () => {
	const handler = vi.fn(
		async ({ extension }: { extension: { selected: { id: string } } }, input?: { appointmentId?: string }) => ({
			ok: true as const,
			record: extension.selected.id,
			sent: input?.appointmentId,
		}),
	);

	beforeEach(() => {
		handler.mockClear();
	});

	it('runs with the record from the token, never the one in the input', async () => {
		requestHeaders = bearer(extensionToken('appointment.details.action', BOOKED));
		const action = app().action.extension(
			'appointment.details.action',
			(input) => input as { appointmentId: string },
			handler,
		);

		expect(await action({ appointmentId: OTHER })).toEqual({ ok: true, record: BOOKED, sent: OTHER });
	});

	it('answers unauthorized for a full-page token, another target, or none, without parsing or running', async () => {
		const parse = vi.fn((input: unknown) => input as { appointmentId: string });
		const action = app().action.extension('appointment.details.action', parse, handler);

		for (const token of [
			issuer.token(),
			extensionToken('appointment.details.block'),
			extensionToken('order.details.action'),
		]) {
			requestHeaders = bearer(token);
			expect(await action({ appointmentId: OTHER })).toEqual({ ok: false, error: 'unauthorized' });
		}

		requestHeaders = new Headers({ [ID_TOKEN_HEADER]: extensionToken('appointment.details.action') });
		expect(await action({ appointmentId: OTHER })).toEqual({ ok: false, error: 'unauthorized' });
		expect(parse).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it('answers invalid_input when parse throws, and takes no input without a parser', async () => {
		requestHeaders = bearer(extensionToken('appointment.details.action'));
		const parse = () => {
			throw new Error('bad');
		};

		expect(await app().action.extension('appointment.details.action', parse, handler)({})).toEqual({
			ok: false,
			error: 'invalid_input',
		});
		expect(await app().action.extension('appointment.details.action', handler)()).toEqual({
			ok: true,
			record: BOOKED,
			sent: undefined,
		});
	});

	it('run by runAction, follows the session it is given: extension sessions only, of its target', async () => {
		const iat = Math.floor(Date.now() / 1000);
		const claims = {
			iss: ISSUER,
			aud: CLIENT_ID,
			sub: 'user-1',
			dest: 'store-1',
			lvl: 'manage' as const,
			sid: 'sid-1',
			jti: 'jti-1',
			iat,
			nbf: iat,
			exp: iat + 60,
		};
		const extensionSession = sessionFromVerifiedClaims(
			{ ...claims, ext: { tgt: 'appointment.details.action', h: 'add-note', rid: BOOKED } },
			'token',
		);
		const fullSession = sessionFromVerifiedClaims(claims, 'token');
		const opencals = app();
		const extensionAction = opencals.action.extension(
			'appointment.details.action',
			(input) => input as object,
			handler,
		);
		const plainAction = opencals.action(async () => 'ran');

		expect(await runAction(extensionAction, { appointmentId: OTHER }, { session: extensionSession })).toMatchObject(
			{
				record: BOOKED,
			},
		);
		expect(await runAction(extensionAction, {}, { session: fullSession })).toEqual({
			ok: false,
			error: 'unauthorized',
		});
		expect(await runAction(plainAction, undefined, { session: extensionSession })).toEqual({
			ok: false,
			error: 'unauthorized',
		});
		expect(await runAction(plainAction, undefined, { session: fullSession })).toBe('ran');
	});
});
