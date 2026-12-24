import { describe, expect, it, vi } from 'vitest';
import { createOAuthPopup, oauthPopupPage } from '../../src/oauth-popup';
import type { OAuthPopupConfig } from '../../src/oauth-popup/types';
import { MemoryOAuthStateStore } from '../../src/storage/memory';
import { sessionFromVerifiedClaims } from '../../src/testing';

const APP = 'https://zoom.apps.opencals.com';
const member = sessionFromVerifiedClaims(
	{
		iss: 'i',
		aud: 'a',
		sub: 'user-1',
		dest: 'store-1',
		lvl: 'personal',
		sid: 'sid-1',
		jti: 'j',
		iat: 1,
		nbf: 1,
		exp: 2,
	},
	't',
);

function zoom(overrides: Partial<OAuthPopupConfig> = {}) {
	const states = new MemoryOAuthStateStore();
	const exchangeCode = vi.fn<OAuthPopupConfig['exchangeCode']>(async () => ({
		status: 'connected',
		page: { title: 'Zoom is connected', message: 'You can close this window.' },
	}));
	const popup = createOAuthPopup({
		provider: 'zoom',
		providerName: 'Zoom',
		providerOrigin: 'https://zoom.us',
		appUrl: APP,
		states,
		readSession: async (request) => (request.headers.get('authorization') ? member : null),
		authorizeUrl: (state) => `https://zoom.us/oauth/authorize?state=${state}`,
		exchangeCode,
		log: () => undefined,
		...overrides,
	});

	return { popup, states, exchangeCode };
}

describe('createOAuthPopup for another provider', () => {
	it('derives the paths, the cookie name and the page texts from the provider', async () => {
		const { popup } = zoom();
		const started = await popup.start(member, 'conn-1');

		expect(started.url).toBe(`/zoom/connect?state=${started.state}`);

		const page = await (await popup.connect(new Request(`${APP}${started.url}`))).text();
		expect(page).toContain('<title>Connecting Zoom</title>');
		expect(page).toContain("fetch('/api/zoom/consent-start'");
		expect(page).toContain("indexOf('https://zoom.us/') === 0");

		const toProvider = await popup.consentStart(
			new Request(`${APP}/api/zoom/consent-start`, {
				method: 'POST',
				body: JSON.stringify({ state: started.state, secret: started.secret }),
			}),
		);
		expect(await toProvider.json()).toEqual({ url: `https://zoom.us/oauth/authorize?state=${started.state}` });
		expect(toProvider.headers.get('set-cookie')).toMatch(
			/^__Host-ocal_zoom_flow=[^;]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/,
		);
	});

	it('hands the app the code of this browser’s flow and records its outcome for the poll', async () => {
		const { popup, exchangeCode } = zoom();
		const started = await popup.start(member, 'conn-1');
		const toProvider = await popup.consentStart(
			new Request(`${APP}/api/zoom/consent-start`, { method: 'POST', body: JSON.stringify(started) }),
		);
		const cookie = toProvider.headers.get('set-cookie')!.split(';')[0]!;

		const done = await popup.callback(
			new Request(`${APP}/zoom/callback?state=${started.state}&code=abc`, { headers: { cookie } }),
		);

		expect(done.status).toBe(200);
		expect(exchangeCode).toHaveBeenCalledWith(
			expect.objectContaining({ state: started.state, code: 'abc', error: null }),
		);
		const poll = (authorization?: string) =>
			popup.status(
				new Request(`${APP}/api/zoom/consent-status`, {
					method: 'POST',
					headers: authorization ? { authorization } : {},
					body: JSON.stringify({ state: started.state }),
				}),
			);
		expect(await (await poll('Bearer t')).json()).toEqual({ status: 'connected' });
		expect((await poll()).status).toBe(401);
	});
});

describe('oauthPopupPage', () => {
	it('answers a page in the popup’s look with the given status, not cached and without cookies', async () => {
		const response = oauthPopupPage({ title: 'Google was not connected', message: 'Try again <later>.' }, 500);

		expect(response.status).toBe(500);
		expect(response.headers.get('content-type')).toContain('text/html');
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.getSetCookie()).toEqual([]);
		expect(await response.text()).toContain('Try again &lt;later&gt;.');
	});
});

describe("the popup in the member's language", () => {
	const german = {
		lang: 'de',
		handoff: { title: 'Zoom wird verbunden', message: 'Zoom wird geöffnet …' },
		expired: { title: 'Dieser Link ist abgelaufen', message: 'Schließe dieses Fenster.' },
		otherBrowser: { title: 'Zoom wurde nicht verbunden', message: 'Anderer Browser.' },
		unavailable: { title: 'Zoom wurde nicht verbunden', message: 'Etwas ist schiefgelaufen.' },
		close: 'Schließen',
		backToApp: 'Versuche es dann in Opencals noch einmal.',
	};
	const texts = vi.fn(async (locale: string | null) => (locale === 'de' ? german : {}));

	it('keeps the language with the flow and puts it on the connect link', async () => {
		const { popup, states } = zoom({ locale: async () => 'de', texts });
		const started = await popup.start(member, 'conn-1');

		expect(started.url).toBe(`/zoom/connect?state=${started.state}&locale=de`);
		expect((await states.get(started.state))?.locale).toBe('de');

		const page = await (await popup.connect(new Request(`${APP}${started.url}`))).text();
		expect(page).toContain('<html lang="de">');
		expect(page).toContain('<title>Zoom wird verbunden</title>');
		expect(page).toContain("'Dieser Link ist abgelaufen'");
	});

	it('answers the callback in the flow’s language, and hands exchangeCode the flow with it', async () => {
		const { popup } = zoom({
			locale: async () => 'de',
			texts,
			exchangeCode: vi.fn(async ({ flow }) => ({
				status: 'failed' as const,
				reason: 'denied',
				page: { title: `failed in ${flow.locale}`, message: '-' },
			})),
		});
		const started = await popup.start(member, 'conn-1');
		const toProvider = await popup.consentStart(
			new Request(`${APP}/api/zoom/consent-start`, { method: 'POST', body: JSON.stringify(started) }),
		);
		const cookie = toProvider.headers.get('set-cookie')!.split(';')[0]!;

		const done = await popup.callback(
			new Request(`${APP}/zoom/callback?state=${started.state}&code=abc`, { headers: { cookie } }),
		);
		const page = await done.text();

		expect(page).toContain('<title>failed in de</title>');
		expect(page).toContain('<html lang="de">');
		expect(page).toContain('>Schließen</button>');
		expect(page).toContain('Versuche es dann in Opencals noch einmal.');
	});

	it('answers in English where no flow names a language, and never takes markup from the link', async () => {
		const { popup } = zoom({ locale: async () => 'de', texts });

		const unknown = await (
			await popup.callback(new Request(`${APP}/zoom/callback?state=${'x'.repeat(43)}`))
		).text();
		expect(unknown).toContain('<html lang="en">');
		expect(unknown).toContain('<title>This link has expired</title>');
		expect(unknown).toContain('>Close</button>');

		const forged = await (
			await popup.connect(new Request(`${APP}/zoom/connect?state=${'x'.repeat(43)}&locale=%3Cb%3E`))
		).text();
		expect(texts).toHaveBeenLastCalledWith(null);
		expect(forged).not.toContain('<b>');
	});

	it('starts a flow without a language when the app gives none, as before', async () => {
		const { popup, states } = zoom();
		const started = await popup.start(member, 'conn-1');

		expect(started.url).toBe(`/zoom/connect?state=${started.state}`);
		expect((await states.get(started.state))?.locale).toBeUndefined();
	});
});
