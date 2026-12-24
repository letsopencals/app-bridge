import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpencalsApp } from '../../src/app/create-opencals-app';
import { OpencalsConfigError } from '../../src/app/errors';
import { createOpencalsProxy } from '../../src/proxy';
import { memoryStorage } from '../../src/storage/memory';

/** The request headers the proxy hands on to the page, as Next reads them from its response. */
function handedOn(response: Response): Record<string, string> {
	const names = (response.headers.get('x-middleware-override-headers') ?? '').split(',').filter(Boolean);

	return Object.fromEntries(names.map((name) => [name, response.headers.get(`x-middleware-request-${name}`) ?? '']));
}

const DASHBOARD = 'https://app.opencals.com';

describe('frame proxy', () => {
	it('lets the request through with frame-ancestors set to the dashboard and no Referer', () => {
		const proxy = createOpencalsProxy({ dashboardOrigin: DASHBOARD });
		const response = proxy(new NextRequest('https://calendar.apps.opencals.com/?id_token=abc'));

		expect(response.headers.get('x-middleware-next')).toBe('1');
		expect(response.headers.get('content-security-policy')).toBe(`frame-ancestors ${DASHBOARD}`);
		expect(response.headers.get('referrer-policy')).toBe('no-referrer');
	});

	it('frames an extension route like any page and hands its first load on with the ext flag left in the URL', () => {
		const proxy = createOpencalsProxy({ dashboardOrigin: DASHBOARD });
		const response = proxy(
			new NextRequest('https://calendar.apps.opencals.com/extensions/note?id_token=abc&store=s1&locale=de&ext=1'),
		);

		expect(response.headers.get('x-middleware-next')).toBe('1');
		expect(response.headers.get('x-middleware-rewrite')).toBeNull();
		expect(response.headers.get('content-security-policy')).toBe(`frame-ancestors ${DASHBOARD}`);
		expect(handedOn(response)).toMatchObject({ 'x-opencals-id-token': 'abc' });
	});

	it('sets only the two frame headers and never answers for the page', () => {
		const proxy = createOpencalsProxy({ dashboardOrigin: DASHBOARD });
		const response = proxy(new NextRequest('https://calendar.apps.opencals.com/api/webhooks', { method: 'POST' }));
		const own = [...response.headers.keys()].filter((name) => !name.startsWith('x-middleware-'));

		expect(own.sort()).toEqual(['content-security-policy', 'referrer-policy']);
		expect(response.status).toBe(200);
	});

	it('frames an HTML document only from the dashboard, whoever asks to frame it', () => {
		const proxy = createOpencalsProxy({ dashboardOrigin: DASHBOARD });
		const response = proxy(
			new NextRequest('https://calendar.apps.opencals.com/settings', {
				headers: { accept: 'text/html', 'sec-fetch-dest': 'iframe', referer: 'https://evil.example/' },
			}),
		);
		const directives = (response.headers.get('content-security-policy') ?? '').split(';').map((d) => d.trim());

		expect(directives).toEqual([`frame-ancestors ${DASHBOARD}`]);
		expect(directives.join(' ')).not.toContain('evil.example');
		expect(directives.join(' ')).not.toMatch(/\*|'self'/);
	});

	it('refuses a dashboard origin that is not a bare https origin on the first request', () => {
		for (const bad of [
			'app.opencals.com',
			'http://app.opencals.com',
			'https://app.opencals.com/path',
			'https://app.opencals.com?x=1',
			'https://user@app.opencals.com',
			'https://*.opencals.com',
			'https://a.com;sandbox',
			'https://a.com:8443;sandbox',
			'*',
			"https://app.opencals.com; script-src 'unsafe-inline'",
			'',
		]) {
			const proxy = createOpencalsProxy({ dashboardOrigin: bad });
			expect(() => proxy(new NextRequest('https://calendar.apps.opencals.com/')), bad).toThrow(TypeError);
		}
	});
});

describe('the dashboard origin', () => {
	afterEach(() => vi.unstubAllEnvs());

	const app = (dashboardUrl?: string) =>
		createOpencalsApp({
			appHandle: 'test-app',
			apiUrl: 'https://api.test',
			clientId: 'client-1',
			...(dashboardUrl === undefined ? {} : { dashboardUrl }),
			access: {},
			storage: memoryStorage(),
		});

	it('normalizes a trailing slash and allows http only on loopback', () => {
		expect(app('https://app.opencals.com/').dashboardOrigin()).toBe(DASHBOARD);
		expect(app('http://localhost:8310').dashboardOrigin()).toBe('http://localhost:8310');
		expect(app('http://[::1]:8310').dashboardOrigin()).toBe('http://[::1]:8310');
		expect(app('https://App.Opencals.com:8443').dashboardOrigin()).toBe('https://app.opencals.com:8443');
		expect(() => app('http://app.opencals.com').dashboardOrigin()).toThrow(OpencalsConfigError);
	});

	it('answers every request with a plain 500 naming the variable to set while it is missing, and logs it', async () => {
		vi.stubEnv('OPENCALS_DASHBOARD_URL', '');
		const log = vi.fn();
		const opencals = createOpencalsApp({
			appHandle: 'test-app',
			apiUrl: 'https://api.test',
			clientId: 'client-1',
			access: {},
			storage: memoryStorage(),
			log,
		});

		for (const path of ['/', '/api/webhooks']) {
			const response = opencals.proxy(new NextRequest(`https://calendar.apps.opencals.com${path}`));

			expect(response.status).toBe(500);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(response.headers.get('content-type')).toContain('text/plain');
			expect(response.headers.get('x-middleware-next')).toBeNull();
			expect(await response.text()).toBe('This app is not configured: set OPENCALS_DASHBOARD_URL.');
		}

		expect(log).toHaveBeenCalledWith('error', 'proxy_failed', {
			error: 'OpencalsConfigError',
			variable: 'OPENCALS_DASHBOARD_URL',
		});

		vi.stubEnv('OPENCALS_DASHBOARD_URL', 'https://app.opencals.com');
		const configured = opencals.proxy(new NextRequest('https://calendar.apps.opencals.com/'));
		expect(configured.headers.get('content-security-policy')).toBe(`frame-ancestors ${DASHBOARD}`);
	});

	it('comes from OPENCALS_DASHBOARD_URL and is required in every environment, with no local default', () => {
		vi.stubEnv('OPENCALS_DASHBOARD_URL', 'https://app.opencals.com');
		expect(app().dashboardOrigin()).toBe(DASHBOARD);

		vi.stubEnv('OPENCALS_DASHBOARD_URL', '');
		for (const environment of ['development', 'test', 'production']) {
			vi.stubEnv('NODE_ENV', environment);
			expect(() => app().dashboardOrigin()).toThrow(/OPENCALS_DASHBOARD_URL is not set/);
		}
	});
});

describe('the id_token handed on to authenticate()', () => {
	const proxy = createOpencalsProxy({ dashboardOrigin: DASHBOARD });

	it("moves the first load's id_token into the internal request header, leaving the URL as it is", () => {
		const response = proxy(new NextRequest('https://calendar.apps.opencals.com/settings?id_token=abc&store=s1'));

		expect(handedOn(response)['x-opencals-id-token']).toBe('abc');
		expect(response.headers.get('location')).toBeNull();
		expect(response.headers.get('x-middleware-rewrite')).toBeNull();
	});

	it('overwrites a spoofed incoming copy of the internal header, with or without an id_token', () => {
		const spoofed = { 'x-opencals-id-token': 'spoofed' };
		// OpenNext lays the proxy's request headers over the incoming ones and never deletes one, so the proxy must
		// always set the header for a spoofed copy not to survive.
		const overlaid = (url: string) =>
			({ ...spoofed, ...handedOn(proxy(new NextRequest(url, { headers: spoofed }))) })['x-opencals-id-token'];

		expect(overlaid('https://calendar.apps.opencals.com/')).toBe('');
		expect(overlaid('https://calendar.apps.opencals.com/?id_token=real')).toBe('real');
	});

	it('hands on an id_token only from a GET or HEAD document load', () => {
		const response = proxy(
			new NextRequest('https://calendar.apps.opencals.com/api/thing?id_token=abc', { method: 'POST' }),
		);

		expect(handedOn(response)['x-opencals-id-token']).toBe('');
	});

	it('keeps the other request headers, the Bearer token among them', () => {
		const response = proxy(
			new NextRequest('https://calendar.apps.opencals.com/', {
				headers: { authorization: 'Bearer t', 'x-other': '1' },
			}),
		);

		expect(handedOn(response)).toMatchObject({ authorization: 'Bearer t', 'x-other': '1' });
	});
});

describe("the member's language handed on to opencals.locale()", () => {
	const proxy = createOpencalsProxy({ dashboardOrigin: DASHBOARD });
	const locale = (url: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
		handedOn(proxy(new NextRequest(url, init)))['x-opencals-handed-locale'];

	it("hands on the first load's locale query value", () => {
		expect(locale('https://meet.apps.opencals.com/?id_token=abc&locale=de')).toBe('de');
	});

	it('hands on the header the head script adds to later requests: navigations, server actions, route fetches', () => {
		const headers = { 'x-opencals-locale': 'uk' };

		expect(locale('https://meet.apps.opencals.com/settings', { headers: { ...headers, rsc: '1' } })).toBe('uk');
		expect(
			locale('https://meet.apps.opencals.com/', { method: 'POST', headers: { ...headers, 'next-action': 'a1' } }),
		).toBe('uk');
		expect(locale('https://meet.apps.opencals.com/api/google/consent-status', { method: 'POST', headers })).toBe(
			'uk',
		);
	});

	it("prefers the first load's query value to a header, and reads the query only on a document load", () => {
		const headers = { 'x-opencals-locale': 'fr' };

		expect(locale('https://meet.apps.opencals.com/?locale=de', { headers })).toBe('de');
		expect(locale('https://meet.apps.opencals.com/?locale=de', { method: 'POST', headers })).toBe('fr');
		expect(locale('https://meet.apps.opencals.com/?locale=de', { method: 'POST' })).toBe('');
	});

	it('overwrites a spoofed incoming copy of the internal header, with or without a locale', () => {
		const spoofed = { 'x-opencals-handed-locale': 'ru' };
		const overlaid = (url: string, headers: Record<string, string> = {}) =>
			({ ...spoofed, ...handedOn(proxy(new NextRequest(url, { headers: { ...spoofed, ...headers } }))) })[
				'x-opencals-handed-locale'
			];

		expect(overlaid('https://meet.apps.opencals.com/')).toBe('');
		expect(overlaid('https://meet.apps.opencals.com/?locale=de')).toBe('de');
		expect(overlaid('https://meet.apps.opencals.com/', { 'x-opencals-locale': 'sv' })).toBe('sv');
	});

	it('refuses a value that is not a language tag', () => {
		for (const bad of ['<script>', 'de;q=1', 'a', 'de-' + 'x'.repeat(20), '../en', 'de de', '']) {
			expect(locale(`https://meet.apps.opencals.com/?${new URLSearchParams({ locale: bad })}`), bad).toBe('');
			expect(
				locale('https://meet.apps.opencals.com/', { method: 'POST', headers: { 'x-opencals-locale': bad } }),
				bad,
			).toBe('');
		}
	});
});
