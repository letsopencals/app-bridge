import { describeError } from '../internal/describe-error';
import { guardedRoute } from '../internal/guarded-route';
import { json } from '../internal/json';
import { wellFormedLocale } from '../internal/locale';
import { randomToken, safeEqual, sha256Base64Url } from '../internal/signing';
import type { AppSession } from '../session/types';
import type { OAuthStateRecord } from '../storage/types';
import { clearBindingCookie, isSameBrowser, newBrowserBinding, setBindingCookie } from './browser-binding';
import { consentHandoffPage, ENGLISH_FRAME, popupPage } from './popup-page';
import type {
	OAuthPopup,
	OAuthPopupConfig,
	OAuthPopupOutcome,
	OAuthPopupStarted,
	OAuthPopupStatus,
	OAuthPopupTexts,
	PopupFrameText,
	PopupPageText,
} from './types';

/** How long a popup flow may take, from the click to the provider's redirect back. */
const DEFAULT_TTL_SECONDS = 600;
/**
 * States and popup secrets are 32 random bytes, base64url: exactly 43 characters. Anything else is refused before
 * storage is read, so junk requests to the popup's routes cost no storage call.
 */
const RANDOM_TOKEN = /^[A-Za-z0-9_-]{43}$/;

interface Texts {
	handoff: PopupPageText;
	expired: PopupPageText;
	otherBrowser: PopupPageText;
	unavailable: PopupPageText;
	/** The pages' language and Close button. */
	frame: Required<PopupFrameText>;
}

/**
 * A provider's OAuth consent in a popup opened from the embedded page. The popup runs top-level, where there is no
 * session, so each flow is recorded under a fresh `state` bound to the member, store and dashboard login, with the
 * hash of a one-time `secret` the frame hands only to the popup it opened (in `window.name`). The popup's first page
 * trades that secret for the provider URL and binds the flow to its browser with a cookie; the callback is accepted
 * only from that browser. The frame learns the outcome by polling with `state`.
 *
 * The app supplies the provider: its consent URL and what to do with the code (`exchangeCode`). With `locale`, the
 * member's language goes with the flow (on the connect link and in its record), and the pages answer in it.
 */
export function createOAuthPopup(config: OAuthPopupConfig): OAuthPopup {
	const ttlSeconds = config.ttlSeconds ?? DEFAULT_TTL_SECONDS;
	const cookieName = `ocal_${config.provider}_flow`;
	const paths = {
		connect: config.paths?.connect ?? `/${config.provider}/connect`,
		consentStart: config.paths?.consentStart ?? `/api/${config.provider}/consent-start`,
	};
	const texts = (locale: string | null) => textsIn(config, locale);
	const event = (name: string) => `${config.provider}_${name}`;
	const appUrl = () => (typeof config.appUrl === 'function' ? config.appUrl() : config.appUrl);

	async function start(session: AppSession, subject: string): Promise<OAuthPopupStarted> {
		const state = randomToken();
		const secret = randomToken();
		const locale = wellFormedLocale(await config.locale?.());
		await config.states.create(
			state,
			{
				userId: session.userId,
				storeId: session.storeId,
				sid: session.sid,
				subject,
				...(locale ? { locale } : {}),
			},
			ttlSeconds,
			sha256Base64Url(secret),
		);
		const query = new URLSearchParams({ state, ...(locale ? { locale } : {}) });

		return { ok: true, state, secret, url: `${paths.connect}?${query}` };
	}

	/**
	 * The popup's first page. It reads nothing from storage and sets no cookie: its script takes the secret the frame
	 * left in `window.name` and asks `consentStart` for the provider URL. Opened any other way (a forwarded link), it
	 * has no secret and goes nowhere. It is written in the language on its link; only its text depends on that.
	 */
	async function connect(request: Request): Promise<Response> {
		const params = new URL(request.url).searchParams;
		const state = stateParam(params.get('state'));
		const text = await texts(wellFormedLocale(params.get('locale')));

		return state
			? consentHandoffPage(
					text.handoff,
					text.expired,
					{ consentStartPath: paths.consentStart, providerOrigin: config.providerOrigin },
					text.frame.lang,
				)
			: popupPage(text.expired, 400, text.frame);
	}

	/**
	 * `{ state, secret }` from the popup's page: for the popup the frame opened (the secret's hash matches the
	 * flow's), binds the flow to this browser once and answers the provider URL. The secret works once; anything else
	 * is refused with no cookie.
	 */
	async function consentStart(request: Request): Promise<Response> {
		const body = (await request.json().catch(() => null)) as { state?: unknown; secret?: unknown } | null;
		const state = stateParam(typeof body?.state === 'string' ? body.state : null);
		const secret = stateParam(typeof body?.secret === 'string' ? body.secret : null) ?? '';
		const record = state && secret ? await config.states.get(state) : null;
		const isOurPopup = !!record?.popupSecretHash && safeEqual(sha256Base64Url(secret), record.popupSecretHash);
		const binding = newBrowserBinding();

		if (!state || !isOurPopup || !(await config.states.bindBrowser(state, binding.hash))) {
			config.log('warn', event('consent_start_refused'), {});
			return json(400, { error: 'expired' });
		}

		const headers = new Headers({ 'cache-control': 'no-store' });
		setBindingCookie(headers, cookieName, appUrl(), binding.value, ttlSeconds);

		return json(200, { url: config.authorizeUrl(state) }, headers);
	}

	/**
	 * The provider's redirect, top-level in the popup. The `state` is claimed once and must come with the cookie of
	 * the browser that went on to the provider; then the app's `exchangeCode` finishes it. The outcome is recorded for
	 * the frame's poll, and the page closes.
	 */
	async function callback(request: Request): Promise<Response> {
		const { response, isThisBrowsersFlow } = await callbackOutcome(request);

		// Only the flow the cookie was set for ends it; a forged or stale callback leaves this browser's flow alone.
		if (isThisBrowsersFlow) {
			clearBindingCookie(response.headers, cookieName, appUrl());
		}

		return response;
	}

	async function callbackOutcome(request: Request): Promise<{ response: Response; isThisBrowsersFlow: boolean }> {
		const params = new URL(request.url).searchParams;
		const state = stateParam(params.get('state'));
		let flow: OAuthStateRecord | null = null;
		let isThisBrowsersFlow = false;

		try {
			flow = state ? await config.states.claim(state) : null;

			if (!state || !flow) {
				config.log('warn', event('state_refused'), {});
				const text = await texts(null);
				return { response: popupPage(text.expired, 400, text.frame), isThisBrowsersFlow };
			}

			isThisBrowsersFlow = isSameBrowser(request, cookieName, appUrl(), flow.browserHash);

			if (!isThisBrowsersFlow) {
				const text = await texts(flow.locale ?? null);
				const response = await failed(state, 'other_browser', text.otherBrowser, 400, text.frame);
				return { response, isThisBrowsersFlow };
			}

			const outcome = await config.exchangeCode({
				state,
				flow,
				code: params.get('code'),
				error: params.get('error'),
			});

			return { response: await record(state, flow, outcome), isThisBrowsersFlow };
		} catch (error) {
			// Storage or the provider failed: the popup says so, and the frame learns it failed instead of waiting out
			// its poll (when the flow was claimed and the outcome can still be written).
			config.log('error', event('callback_failed'), describeError(error));

			if (state && flow) {
				await config.states.finish(state, { status: 'failed', reason: 'unavailable' }).catch(() => undefined);
			}

			const text = await texts(flow?.locale ?? null).catch(() => textsIn({ ...config, texts: undefined }, null));
			return { response: popupPage(text.unavailable, 500, text.frame), isThisBrowsersFlow };
		}
	}

	async function record(state: string, flow: OAuthStateRecord, outcome: OAuthPopupOutcome): Promise<Response> {
		const { frame } = await texts(flow.locale ?? null);

		if (outcome.status === 'failed') {
			return failed(state, outcome.reason, outcome.page, outcome.httpStatus ?? 400, frame);
		}

		await config.states.finish(state, { status: 'connected' });
		await config.onLinked?.(flow);

		return popupPage(outcome.page, 200, frame);
	}

	async function failed(
		state: string,
		reason: string,
		page: PopupPageText,
		status: number,
		frame: PopupFrameText,
	): Promise<Response> {
		await config.states.finish(state, { status: 'failed', reason });
		config.log('warn', event('consent_failed'), { reason });

		return popupPage(page, status, frame);
	}

	/**
	 * `{ "state": "…" }` (in the body, so it stays out of URLs): the outcome of a flow the same member, store and
	 * dashboard login started. Any other session gets the answer for an unknown state. Only a refused session token
	 * answers 401 (the head script retries those with a fresh token).
	 */
	async function status(request: Request): Promise<Response> {
		const session = await config.readSession(request);

		if (!session) {
			return json(401, { error: 'unauthorized' });
		}

		const body = (await request.json().catch(() => null)) as { state?: unknown } | null;
		const state = stateParam(typeof body?.state === 'string' ? body.state : null);
		const flow = state ? await config.states.get(state) : null;

		if (!flow || !isBoundTo(flow, session)) {
			return json(404, { error: 'unknown_state' });
		}

		return json(200, statusOf(flow));
	}

	return {
		start,
		connect: guardedRoute(event('connect'), config.log, connect),
		consentStart: guardedRoute(event('consent_start'), config.log, consentStart),
		// Top-level in the popup: the member sees this answer, so it is a page even when nothing else works.
		callback: guardedRoute(event('callback'), config.log, callback, () => {
			const text = englishTexts(config.providerName);
			return popupPage(text.unavailable, 500, text.frame);
		}),
		status: guardedRoute(event('consent_status'), config.log, status),
	};
}

/** The pages' texts in `locale`: the app's, where it gives them, over the English defaults. */
async function textsIn(config: OAuthPopupConfig, locale: string | null): Promise<Texts> {
	const given: OAuthPopupTexts =
		(typeof config.texts === 'function' ? await config.texts(locale) : config.texts) ?? {};
	const english = englishTexts(config.providerName);

	return {
		handoff: given.handoff ?? english.handoff,
		expired: given.expired ?? english.expired,
		otherBrowser: given.otherBrowser ?? english.otherBrowser,
		unavailable: given.unavailable ?? english.unavailable,
		frame: {
			lang: given.lang ?? english.frame.lang,
			close: given.close ?? english.frame.close,
			backToApp: given.backToApp ?? english.frame.backToApp,
		},
	};
}

/** The default texts, in English, naming the provider. */
function englishTexts(name: string): Texts {
	const notConnected = `${name} was not connected`;

	return {
		handoff: { title: `Connecting ${name}`, message: `Opening ${name}…` },
		expired: {
			title: 'This link has expired',
			message: `Close this window and connect ${name} again from Opencals.`,
		},
		otherBrowser: {
			title: notConnected,
			message: `This sign-in was started in another browser. Connect ${name} again from Opencals in this one.`,
		},
		unavailable: {
			title: notConnected,
			message: 'Something went wrong. Close this window and try again.',
		},
		frame: ENGLISH_FRAME,
	};
}

function statusOf(flow: OAuthStateRecord): OAuthPopupStatus {
	if (flow.status === 'connected') {
		return { status: 'connected' };
	}

	if (flow.status === 'failed') {
		return { status: 'failed', reason: flow.reason ?? 'failed' };
	}

	return { status: 'pending' };
}

function isBoundTo(flow: OAuthStateRecord, session: AppSession): boolean {
	return flow.userId === session.userId && flow.storeId === session.storeId && flow.sid === session.sid;
}

/** The value when it has the shape of a state or secret this module makes, else null. */
function stateParam(value: string | null): string | null {
	return value && RANDOM_TOKEN.test(value) ? value : null;
}
