/**
 * The Google Calendar app's binding cookie, as the package's popup makes it for `provider: 'google'`: the copied
 * tests beside this file run unchanged against it.
 */
import * as binding from '../../../src/oauth-popup/browser-binding';

const NAME = 'ocal_google_flow';

export const newBrowserBinding = binding.newBrowserBinding;

export function isSameBrowser(request: Request, appBaseUrl: string, browserHash: string | undefined): boolean {
	return binding.isSameBrowser(request, NAME, appBaseUrl, browserHash);
}

export function setBindingCookie(headers: Headers, appBaseUrl: string, value: string, maxAgeSeconds: number): void {
	binding.setBindingCookie(headers, NAME, appBaseUrl, value, maxAgeSeconds);
}

export function clearBindingCookie(headers: Headers, appBaseUrl: string): void {
	binding.clearBindingCookie(headers, NAME, appBaseUrl);
}
