import { runInNewContext } from 'node:vm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { DASHBOARD_LOCALES } from '../../src/app/locales';
import { localeHeadScript } from '../../src/internal/locale-script';
import { memoryStorage } from '../../src/storage/memory';
import { runAction, sessionFromVerifiedClaims } from '../../src/testing';
import { CLIENT_ID, ISSUER, TestIssuer } from '../support/session-tokens';

let requestHeaders = new Headers();

vi.mock('next/headers', () => ({ headers: async () => requestHeaders }));

const issuer = new TestIssuer();
const app = (locales: readonly string[] = DASHBOARD_LOCALES) =>
	createOpencalsApp({
		appHandle: 'test-app',
		apiUrl: 'https://api.test',
		dashboardUrl: 'https://app.opencals.test',
		clientId: CLIENT_ID,
		issuer: ISSUER,
		jwksUrl: issuer.jwksUrl,
		access: { personal: true },
		storage: memoryStorage(),
		locales,
	});

/** The request headers the proxy hands on to the page, as Next reads them from its response. */
function handedOn(response: Response): Headers {
	const names = (response.headers.get('x-middleware-override-headers') ?? '').split(',').filter(Boolean);

	return new Headers(
		names.map((name): [string, string] => [name, response.headers.get(`x-middleware-request-${name}`) ?? '']),
	);
}

beforeAll(() => issuer.start());
beforeEach(() => {
	requestHeaders = new Headers();
});
afterAll(() => issuer.stop());

describe('opencals.locale()', () => {
	it("answers the language the proxy handed on, as one of the app's locales", async () => {
		requestHeaders = new Headers({ 'x-opencals-handed-locale': 'de' });
		expect(await app().locale()).toBe('de');

		requestHeaders = new Headers({ 'x-opencals-handed-locale': 'pt-BR' });
		expect(await app().locale()).toBe('pt');

		requestHeaders = new Headers({ 'x-opencals-handed-locale': 'nb' });
		expect(await app().locale()).toBe('no');
	});

	it('falls back to English without a language, or with one the app has no messages for', async () => {
		expect(await app().locale()).toBe('en');

		requestHeaders = new Headers({ 'x-opencals-handed-locale': 'ja' });
		expect(await app().locale()).toBe('en');

		requestHeaders = new Headers({ 'x-opencals-handed-locale': 'de' });
		expect(await app(['en', 'fr']).locale()).toBe('en');
		expect(await app([]).locale()).toBe('en');
	});

	it('reads only the header the proxy sets, never the one the browser sends', async () => {
		requestHeaders = new Headers({ 'x-opencals-locale': 'de' });

		expect(await app().locale()).toBe('en');
	});

	it('matches a stored language tag by the same rule', () => {
		const opencals = app(['en', 'de', 'pt-BR']);

		expect(opencals.locale.match('DE_at')).toBe('de');
		expect(opencals.locale.match('pt-br')).toBe('pt-BR');
		expect(opencals.locale.match('<b>')).toBe('en');
		expect(opencals.locale.match(null)).toBe('en');
	});
});

describe('opencals.locale.within()', () => {
	it('answers the language it was given inside, matched, and the request’s outside', async () => {
		const opencals = app();
		requestHeaders = new Headers({ 'x-opencals-handed-locale': 'fr' });

		expect(await opencals.locale.within('de-AT', () => opencals.locale())).toBe('de');
		expect(await opencals.locale.within(null, () => opencals.locale())).toBe('en');
		expect(await opencals.locale()).toBe('fr');
	});
});

describe('a server action', () => {
	it('reads the language its request carried through the proxy', async () => {
		const opencals = app();
		const greet = opencals.action(async () => ({ ok: true as const, locale: await opencals.locale() }));
		const response = opencals.proxy(
			new NextRequest('https://meet.apps.opencals.com/', {
				method: 'POST',
				headers: {
					authorization: `Bearer ${issuer.token()}`,
					'next-action': 'action-1',
					'x-opencals-locale': 'uk',
				},
			}),
		);
		requestHeaders = handedOn(response);

		expect(await greet()).toEqual({ ok: true, locale: 'uk' });
	});

	it('run by runAction answers the language the test gives, else English', async () => {
		const opencals = app();
		const greet = opencals.action(async () => ({ ok: true as const, locale: await opencals.locale() }));
		const session = sessionFromVerifiedClaims(
			{
				iss: ISSUER,
				aud: CLIENT_ID,
				sub: 'user-1',
				dest: 'store-1',
				lvl: 'manage',
				sid: 'sid-1',
				jti: 'jti-1',
				iat: 1,
				nbf: 1,
				exp: 2,
			},
			'token',
		);

		expect(await runAction(greet, undefined, { session, locale: 'sv' })).toEqual({ ok: true, locale: 'sv' });
		expect(await runAction(greet, undefined, { session })).toEqual({ ok: true, locale: 'en' });
	});
});

/** A frame's `sessionStorage`, starting with `kept`. */
function storage(kept: Record<string, string> = {}) {
	const values = new Map(Object.entries(kept));

	return {
		values,
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
	};
}

describe("the head script that sends the member's language", () => {
	interface Sent {
		url: string;
		headers: Headers;
	}

	/** Runs the script in a page at `origin` whose fetch (the session token's, in the app) records what it sends. */
	function page(origin = 'https://meet.apps.opencals.com') {
		const sent: Sent[] = [];
		const window = {
			location: { href: `${origin}/settings`, origin },
			fetch(input: RequestInfo | URL, init?: RequestInit) {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				sent.push({
					url,
					headers: new Headers(init?.headers ?? (input instanceof Request ? input.headers : {})),
				});
				return Promise.resolve(new Response('ok'));
			},
		};
		runInNewContext(localeHeadScript('de', true), {
			window,
			Headers,
			Request,
			URL,
			Object,
			sessionStorage: storage(),
		});

		return { fetch: window.fetch as typeof fetch, sent };
	}

	it('adds the language to same-origin requests, keeping their own headers', async () => {
		const { fetch, sent } = page();

		await fetch('/?_rsc=1', { headers: { rsc: '1', authorization: 'Bearer t' } });
		await fetch(
			new Request('https://meet.apps.opencals.com/', { method: 'POST', headers: { 'next-action': 'a' } }),
		);

		expect(sent[0]!.headers.get('x-opencals-locale')).toBe('de');
		expect(sent[0]!.headers.get('authorization')).toBe('Bearer t');
		expect(sent[1]!.headers.get('x-opencals-locale')).toBe('de');
		expect(sent[1]!.headers.get('next-action')).toBe('a');
	});

	it("keeps the language on the session token's retry after a 401, which resends what it was given", async () => {
		const sent: Headers[] = [];
		const window = {
			location: { href: 'https://meet.apps.opencals.com/', origin: 'https://meet.apps.opencals.com' },
			// The head script's fetch: on a 401 it gets a fresh token and sends the same request once more.
			async fetch(input: RequestInfo | URL, init?: RequestInit) {
				for (let attempt = 0; attempt < 2; attempt++) {
					sent.push(new Headers(init?.headers));
					if (attempt === 1) return new Response('ok');
				}
				return new Response('', { status: 401 });
			},
		};
		runInNewContext(localeHeadScript('pl', true), {
			window,
			Headers,
			Request,
			URL,
			Object,
			sessionStorage: storage(),
		});

		await (window.fetch as typeof fetch)('/', { method: 'POST' });

		expect(sent.map((headers) => headers.get('x-opencals-locale'))).toEqual(['pl', 'pl']);
	});

	it('leaves requests to other origins alone', async () => {
		const { fetch, sent } = page();

		await fetch('https://www.googleapis.com/calendar/v3', { headers: { accept: 'application/json' } });

		expect(sent[0]!.headers.has('x-opencals-locale')).toBe(false);
	});

	describe('across a reload of the frame alone', () => {
		/** Runs the script in a document at `href` that the proxy handed `handed` a language for (or none). */
		function load(href: string, locale: string, handed: boolean, kept: Record<string, string> = {}) {
			const url = new URL(href);
			const replaced: string[] = [];
			const window = {
				location: { href, origin: url.origin, replace: (to: string) => void replaced.push(to) },
				fetch: () => Promise.resolve(new Response('ok')),
			};
			const sessionStorage = storage(kept);
			runInNewContext(localeHeadScript(locale, handed), {
				window,
				Headers,
				Request,
				URL,
				Object,
				sessionStorage,
			});

			return { replaced, kept: Object.fromEntries(sessionStorage.values) };
		}

		it('keeps the language the dashboard opened the frame in', () => {
			expect(load('https://meet.test/?locale=de', 'de', true).kept).toEqual({ 'opencals-locale': 'de' });
		});

		it('loads again with the kept language when a document load came without one', () => {
			const { replaced } = load('https://meet.test/settings?tab=a#top', 'en', false, { 'opencals-locale': 'de' });

			expect(replaced).toEqual(['/settings?tab=a&locale=de#top']);
		});

		it('never loads again when the URL names a language already, or the kept one is the answer', () => {
			expect(load('https://meet.test/?locale=xx', 'en', false, { 'opencals-locale': 'de' }).replaced).toEqual([]);
			expect(load('https://meet.test/', 'de', false, { 'opencals-locale': 'de' }).replaced).toEqual([]);
			expect(load('https://meet.test/', 'en', false).replaced).toEqual([]);
		});
	});
});
