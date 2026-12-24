import { AsyncLocalStorage } from 'node:async_hooks';
import type { ExtensionTarget } from '@opencals/app-bridge/protocol';
import { cache } from 'react';
import { createAdmin } from '../internal/admin';
import { createConfigReader } from '../internal/config';
import { forgetStore } from '../internal/forget-store';
import { givenRequest } from '../internal/given-session';
import { FALLBACK_LOCALE, HANDED_LOCALE_HEADER, supportedLocale } from '../internal/locale';
import { consoleLogger } from '../internal/default-logger';
import { once } from '../internal/once';
import { readSession, requestHeaders, sessionTokenOf } from '../internal/read-session';
import { createTokenStore } from '../internal/token-store';
import { complianceRoute, webhookRoute } from '../internal/webhook-routes';
import { createOpencalsProxy } from '../proxy/create-opencals-proxy';
import type { AppSession } from '../session/types';
import type { OpencalsTokens } from '../tokens/types';
import type {
	ActionFactory,
	ActionHandler,
	ActionParser,
	AuthenticatedContext,
	Authenticate,
	AuthenticateOptions,
	ExtensionActionFactory,
	ExtensionActionHandler,
	ExtensionAuthResult,
	ExtensionContext,
	InvalidInput,
	MemberLocale,
	NoInputActionHandler,
	NoInputExtensionActionHandler,
	OpencalsApp,
	OpencalsAppConfig,
	SessionTokenSource,
	Unauthorized,
} from './types';

const UNAUTHORIZED: Unauthorized = { ok: false, error: 'unauthorized' };
const INVALID_INPUT: InvalidInput = { ok: false, error: 'invalid_input' };

/**
 * A full page's context: null for a token minted for an extension. Such a token is bound to one record and opens one
 * extension, so it must never open the whole app, nor a server action of the full app.
 */
function fullPage(context: AuthenticatedContext | null): AuthenticatedContext | null {
	return context && !context.session.claims.ext ? context : null;
}

/** An extension page's context for `target`: null without an extension token of exactly that target. */
function extensionPage<T extends ExtensionTarget>(
	context: AuthenticatedContext | null,
	target: T,
): ExtensionContext<T> | null {
	const ext = context?.session.claims.ext;

	if (!context || !ext || ext.tgt !== target) {
		return null;
	}

	return { ...context, extension: { target, handle: ext.h, selected: { id: ext.rid } } };
}

/**
 * The app's one factory: call it once, in `opencals.server.ts`, and use what it returns everywhere else. Nothing is
 * read or checked until first use, so importing the module never fails a build.
 */
export function createOpencalsApp(config: OpencalsAppConfig): OpencalsApp {
	const log = config.log ?? consoleLogger;
	const settings = createConfigReader(config, log);
	const storage = once(() => (typeof config.storage === 'function' ? config.storage() : config.storage));
	// One store per server: it shares concurrent first exchanges of the same token.
	const tokenStore = once(async () => {
		const { appHandle } = settings.core();
		const { tokenUrl, clientId, clientSecret, cipher } = await settings.tokens();

		return createTokenStore({
			records: storage().tokens,
			cipher,
			app: appHandle,
			tokenUrl,
			clientId,
			clientSecret,
			log: (message, fields) => log('info', message, fields),
		});
	});

	const tokens: OpencalsTokens = {
		getMemberToken: async (session) => (await tokenStore()).getMemberToken(session),
		getStoreToken: async (session) => (await tokenStore()).getStoreToken(session),
		withMemberToken: async (session, call) => (await tokenStore()).withMemberToken(session, call),
		withStoreToken: async (session, call) => (await tokenStore()).withStoreToken(session, call),
		forgetStore: async (storeId) => forgetStore(storage().tokens, settings.core().appHandle, storeId),
	};

	const contextOf = (session: AppSession): AuthenticatedContext => ({
		session,
		admin: createAdmin({
			session,
			tokens,
			access: config.access,
			baseUrl: () => settings.core().adminBaseUrl,
		}),
	});

	const read = async (source: SessionTokenSource): Promise<AuthenticatedContext | null> => {
		const given = givenRequest();

		if (given) {
			return contextOf(given.session);
		}

		const session = await readSession(await requestHeaders(), source, () => settings.core().verify);

		return session ? contextOf(session) : null;
	};

	// One verification per server render and source: a layout and its page share the session and its Admin API
	// clients. Keyed by the source string, never by an options object, which is new on every call.
	const readFrom: Record<SessionTokenSource, () => Promise<AuthenticatedContext | null>> = {
		request: cache(() => read('request')),
		bearer: cache(() => read('bearer')),
	};
	const optional = async (options?: AuthenticateOptions) => fullPage(await readFrom[options?.source ?? 'request']());
	const extension = async <T extends ExtensionTarget>(
		target: T,
		options?: AuthenticateOptions,
	): Promise<ExtensionAuthResult<T>> => {
		const source = options?.source ?? 'request';
		const context = extensionPage(await readFrom[source](), target);

		if (context) {
			return { ok: true, ...context };
		}

		// A document without a token (the frame was reloaded on its own, after the head script took the token out
		// of the address bar) can get one from the dashboard; a token that was refused would only be refused again.
		const carried = !!givenRequest() || !!sessionTokenOf(await requestHeaders(), source);

		return { ok: false, reason: carried ? 'refused' : 'missing' };
	};
	const authenticate: Authenticate = Object.assign(
		async () => {
			const context = fullPage(await readFrom.request());

			if (!context) {
				const { unauthorized } = await import('next/navigation.js');
				unauthorized();
			}

			return context as AuthenticatedContext;
		},
		{ optional, extension },
	);

	/** Verifies the action's session with `accept`, then parses its input and runs its body. */
	const wrapAction = <C, I, R>(
		accept: (context: AuthenticatedContext | null) => C | null,
		parseOrFn: ActionParser<I> | ((context: C) => Promise<R>),
		maybeFn?: (context: C, input: I) => Promise<R>,
	) => {
		return async (input?: unknown) => {
			const context = accept(await read('bearer'));

			if (!context) {
				return UNAUTHORIZED;
			}

			if (!maybeFn) {
				return (parseOrFn as (context: C) => Promise<R>)(context);
			}

			let parsed: I;

			try {
				parsed = (parseOrFn as ActionParser<I>)(input);
			} catch {
				return INVALID_INPUT;
			}

			return maybeFn(context, parsed);
		};
	};

	const extensionAction = (<T extends ExtensionTarget, I, R>(
		target: T,
		parseOrFn: ActionParser<I> | NoInputExtensionActionHandler<T, R>,
		maybeFn?: ExtensionActionHandler<T, I, R>,
	) => wrapAction((context) => extensionPage(context, target), parseOrFn, maybeFn)) as ExtensionActionFactory;

	const action = Object.assign(
		<I, R>(parseOrFn: ActionParser<I> | NoInputActionHandler<R>, maybeFn?: ActionHandler<I, R>) =>
			wrapAction(fullPage, parseOrFn, maybeFn),
		{ extension: extensionAction },
	) as ActionFactory;

	const locales: readonly string[] = [FALLBACK_LOCALE, ...(config.locales ?? [])];
	const match = (value: string | null | undefined) => supportedLocale(value, locales);
	const chosen = new AsyncLocalStorage<string>();
	const locale: MemberLocale = Object.assign(
		async () => {
			const within = chosen.getStore();

			if (within) {
				return within;
			}

			const given = givenRequest();

			if (given) {
				return match(given.locale);
			}

			return match((await requestHeaders()).get(HANDED_LOCALE_HEADER));
		},
		{
			match,
			within: <T>(value: string | null | undefined, fn: () => T): T => chosen.run(match(value), fn),
		},
	);

	const routeOptions = {
		secrets: () => settings.webhookSecrets(),
		nonces: () => storage().nonces,
		log,
	};

	return {
		proxy: createOpencalsProxy({ dashboardOrigin: () => settings.core().dashboardOrigin, log }),
		authenticate,
		action,
		webhooks: (handlers) => webhookRoute(handlers, routeOptions),
		compliance: (handler) => complianceRoute(handler, routeOptions),
		tokens,
		dashboardOrigin: () => settings.core().dashboardOrigin,
		locale,
	};
}
