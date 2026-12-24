import { describe, expect, it } from 'vitest';
import { clearBindingCookie, isSameBrowser, newBrowserBinding, setBindingCookie } from './browser-binding';

describe('the consent popup’s binding cookie', () => {
	it('is a __Host- cookie on https and a plain one without Secure on loopback http', () => {
		const https = new Headers();
		const http = new Headers();
		setBindingCookie(https, 'https://calendar.apps.opencals.com', 'v', 600);
		setBindingCookie(http, 'http://localhost:3999', 'v', 600);
		clearBindingCookie(http, 'http://localhost:3999');

		expect(https.getSetCookie()).toEqual([
			'__Host-ocal_google_flow=v; Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure',
		]);
		expect(http.getSetCookie()).toEqual([
			'ocal_google_flow=v; Path=/; Max-Age=600; HttpOnly; SameSite=Lax',
			'ocal_google_flow=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
		]);
	});

	it('matches only the browser holding the bound value, under the name for its scheme', () => {
		const { value, hash } = newBrowserBinding();
		const request = (cookie: string) => new Request('https://x.test/', { headers: { cookie } });
		const base = 'https://calendar.apps.opencals.com';

		expect(isSameBrowser(request(`a=1; __Host-ocal_google_flow=${value}`), base, hash)).toBe(true);
		expect(isSameBrowser(request(`ocal_google_flow=${value}`), base, hash)).toBe(false);
		expect(isSameBrowser(request(`__Host-ocal_google_flow=${newBrowserBinding().value}`), base, hash)).toBe(false);
		expect(isSameBrowser(request(`__Host-ocal_google_flow=${value}`), base, undefined)).toBe(false);
		expect(isSameBrowser(request(''), base, hash)).toBe(false);
	});
});
