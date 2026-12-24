import { randomToken, safeEqual, sha256Base64Url } from '../internal/signing';

/**
 * The one cookie the popup sets: it ties the callback to the browser that went on to the provider, so nobody can
 * finish a consent link someone else started and attach their account to that person's record. The popup is
 * top-level on the app's own domain, so it is a first-party cookie (Safari included).
 *
 * `__Host-` on https (Secure, Path=/, no Domain); a plain name on loopback http, where Secure cookies aren't kept.
 */
export interface BrowserBinding {
	/** Goes into the cookie. */
	value: string;
	/** Stored with the flow's state. */
	hash: string;
}

export function newBrowserBinding(): BrowserBinding {
	const value = randomToken();

	return { value, hash: sha256Base64Url(value) };
}

/** Whether the request's cookie holds the value whose hash the flow was bound to. */
export function isSameBrowser(
	request: Request,
	name: string,
	appUrl: string,
	browserHash: string | undefined,
): boolean {
	const value = readCookie(request, cookieName(name, appUrl));

	return !!value && !!browserHash && safeEqual(sha256Base64Url(value), browserHash);
}

/** Lasts as long as the flow it binds. */
export function setBindingCookie(
	headers: Headers,
	name: string,
	appUrl: string,
	value: string,
	maxAgeSeconds: number,
): void {
	headers.append('set-cookie', cookie(name, appUrl, value, maxAgeSeconds));
}

export function clearBindingCookie(headers: Headers, name: string, appUrl: string): void {
	headers.append('set-cookie', cookie(name, appUrl, '', 0));
}

function cookie(name: string, appUrl: string, value: string, maxAge: number): string {
	const secure = isHttps(appUrl) ? '; Secure' : '';

	return `${cookieName(name, appUrl)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function cookieName(name: string, appUrl: string): string {
	return isHttps(appUrl) ? `__Host-${name}` : name;
}

function isHttps(appUrl: string): boolean {
	return appUrl.startsWith('https://');
}

function readCookie(request: Request, name: string): string | undefined {
	for (const pair of (request.headers.get('cookie') ?? '').split(';')) {
		const [key, ...rest] = pair.trim().split('=');

		if (key === name) {
			return rest.join('=') || undefined;
		}
	}

	return undefined;
}
