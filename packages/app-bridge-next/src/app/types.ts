import type { AdminClient } from '@opencals/admin-sdk';
import type { ExtensionTarget } from '@opencals/app-bridge/protocol';
import type { NextRequest, NextResponse } from 'next/server.js';
import type { AppSession } from '../session/types';
import type { AppStorage, TokenCipher } from '../storage/types';
import type { NoAccess, OpencalsTokens } from '../tokens/types';
import type { ComplianceHandler, RouteHandler, WebhookHandler, WebhookHandlers } from '../webhooks/types';

/** Severity of a log line. */
export type LogLevel = 'info' | 'warn' | 'error';

/**
 * Writes one structured log line. The package passes ids, codes and counts only, never a token, a code or a URL
 * with a query.
 */
export type OpencalsLogger = (level: LogLevel, message: string, fields: Record<string, unknown>) => void;

/**
 * A secret given as a value, or as a function that reads it (from a secrets manager, say). The function runs at the
 * secret's first use, and its result is kept for the life of the server; a read that fails is tried again on the
 * next use.
 */
export type SecretSource<T> = T | (() => T | Promise<T>);

/** Which Admin API tokens the app uses, as its app config asks for them. */
export interface AccessConfig {
	/** The member's own token (`admin.member()`). */
	personal?: boolean;
	/** The store's token (`admin.store()`), for `store` and `manage` level members. */
	store?: boolean;
}

/**
 * The app's configuration. Every URL and credential defaults to an environment variable and is read and checked
 * once, at first use; a missing one throws an `OpencalsConfigError` that names it.
 *
 * @example
 * ```ts
 * // opencals.server.ts
 * import 'server-only';
 * import { createOpencalsApp } from '@opencals/app-bridge-next';
 * import { memoryStorage } from '@opencals/app-bridge-next/storage/memory';
 *
 * export const opencals = createOpencalsApp({
 *   appHandle: 'my-app',
 *   access: { personal: true },
 *   storage: memoryStorage({ key: 'my-app' }),
 * });
 * ```
 */
export interface OpencalsAppConfig {
	/** The app's handle (lower-case letters, digits and hyphens): namespaces token keys and the encryption context. */
	appHandle: string;
	/**
	 * The Opencals API origin, such as `https://api.opencals.com`. Default: `OPENCALS_API_URL`. The issuer, the JWKS
	 * (`<api>/oauth/jwks`), the token endpoint (`<api>/oauth/token`) and the Admin API base are derived from it.
	 */
	apiUrl?: string;
	/**
	 * The dashboard origin that frames the app, such as `https://app.opencals.com`. Default:
	 * `OPENCALS_DASHBOARD_URL`. Required in every environment: in development, your local dashboard's origin.
	 */
	dashboardUrl?: string;
	/** The app's OAuth client id: the audience of its session tokens. Default: `OPENCALS_CLIENT_ID`. */
	clientId?: string;
	/** The app's OAuth client secret, for token exchanges. Default: `OPENCALS_CLIENT_SECRET`. */
	clientSecret?: SecretSource<string>;
	/** Overrides the session tokens' issuer. Default: `OPENCALS_ISSUER`, else `apiUrl`. */
	issuer?: string;
	/** Overrides the JWKS URL. Default: `OPENCALS_JWKS_URL`, else `<apiUrl>/oauth/jwks`. */
	jwksUrl?: string;
	/** Overrides the token endpoint. Default: `OPENCALS_TOKEN_URL`, else `<apiUrl>/oauth/token`. */
	tokenUrl?: string;
	/** Which Admin API tokens the app uses. */
	access: AccessConfig;
	/**
	 * Where exchanged tokens and handled webhook deliveries are kept. A function is called once, at first use: for
	 * storage whose settings (table names, say) come from an environment that `next build` doesn't have.
	 */
	storage: AppStorage | (() => AppStorage);
	/**
	 * Encrypts tokens at rest. Default: AES-256-GCM envelopes under the 32-byte key in `OPENCALS_TOKEN_KEY` (base64 or
	 * hex), required in production; in development a random key is made per server, so stored tokens last until it
	 * restarts. A function is called once, at the first token exchange.
	 */
	cipher?: TokenCipher | (() => TokenCipher);
	/**
	 * The webhook signing secrets, current first. Default: `OPENCALS_WEBHOOK_SECRET`, plus
	 * `OPENCALS_WEBHOOK_SECRET_PREVIOUS` while rotating. Needed only by `webhooks()` and `compliance()`.
	 */
	webhookSecrets?: SecretSource<readonly string[]>;
	/**
	 * The languages the app has messages for, as the dashboard names them (`de`, `pt`); `DASHBOARD_LOCALES` lists
	 * them all. `opencals.locale()` answers one of these. English is always one: it is the answer for any other.
	 * Default: English only.
	 */
	locales?: readonly string[];
	/** Where log lines go. Default: one JSON line per event on the console. */
	log?: OpencalsLogger;
}

/** An Admin API client, ready to call. */
export interface AdminGranted {
	/** Always true. */
	ok: true;
	/**
	 * The Admin SDK client. A call answered 401 gets a fresh token and is sent once more; a call refused otherwise
	 * throws `OpencalsAdminError`.
	 */
	client: AdminClient;
}

/** An Admin API client, or the reason the session can't have one. */
export type AdminResult = AdminGranted | NoAccess;

/**
 * Admin API access bound to one session. Tokens are exchanged on first use, then reused from storage until they
 * expire; nothing is exchanged until a method is called.
 */
export interface OpencalsAdmin {
	/** A client acting as the member (personal access). Needs `access.personal`. */
	member(): Promise<AdminResult>;
	/** A client acting for the store (store access, `store` and `manage` level members). Needs `access.store`. */
	store(): Promise<AdminResult>;
}

/** A verified session and Admin API access for it. */
export interface AuthenticatedContext {
	/** Who opened the app. */
	session: AppSession;
	/** The Admin API, as this member. */
	admin: OpencalsAdmin;
}

/**
 * Reads and verifies the request's session token. Called directly, for route handlers: without a valid session it
 * calls Next's `unauthorized()`, and the route answers 401. Pages and layouts use `optional()`, and extension pages
 * `extension()`.
 *
 * A token minted for a dashboard extension (one bound to a record) is refused here and by `optional()`: a full page
 * never runs on it. Only `extension()` accepts one.
 */
export interface Authenticate {
	(): Promise<AuthenticatedContext>;
	/**
	 * The context, or null without a valid session. Pages use this: a page whose first load came without a usable
	 * token renders `<OpencalsSessionRefresh/>`, which asks again with a fresh token.
	 */
	optional(options?: AuthenticateOptions): Promise<AuthenticatedContext | null>;
	/**
	 * The context of an extension page for `target`, with the record the dashboard opened it for. It needs a token
	 * minted for an extension of exactly that target; any other token, a full-page one among them, answers
	 * `{ ok: false }`, and the page renders `<OpencalsOpenInApp/>`.
	 *
	 * @example
	 * ```tsx
	 * const auth = await opencals.authenticate.extension('appointment.details.block');
	 * if (!auth.ok) return <OpencalsOpenInApp reason={auth.reason} />;
	 * const appointmentId = auth.extension.selected.id;
	 * ```
	 */
	extension<T extends ExtensionTarget>(target: T, options?: AuthenticateOptions): Promise<ExtensionAuthResult<T>>;
}

/** The extension a session token was minted for, and the record it is bound to. */
export interface ExtensionSelection<T extends ExtensionTarget = ExtensionTarget> {
	/** Where the extension shows, such as `appointment.details.block`. */
	target: T;
	/** The extension's handle, from the app's declaration. */
	handle: string;
	/**
	 * The appointment, order or customer the dashboard page shows. It comes from the signed token only: never take a
	 * record id from the query, the body or an action's input instead.
	 */
	selected: { id: string };
}

/** A verified extension session, Admin API access for it, and the record it is bound to. */
export interface ExtensionContext<T extends ExtensionTarget = ExtensionTarget> extends AuthenticatedContext {
	/** The extension and its record. */
	extension: ExtensionSelection<T>;
}

/**
 * Why `authenticate.extension()` found no extension session: `missing` when the request carried no session token at
 * all (a frame reloaded on its own), `refused` when its token didn't verify or wasn't minted for this target.
 */
export type ExtensionRefusal = 'missing' | 'refused';

/** What `authenticate.extension()` answers. Pass `reason` on to `<OpencalsOpenInApp/>`. */
export type ExtensionAuthResult<T extends ExtensionTarget = ExtensionTarget> =
	({ ok: true } & ExtensionContext<T>) | { ok: false; reason?: ExtensionRefusal };

/** Where a session token may be read from. */
export type SessionTokenSource =
	/** The `Authorization: Bearer` header, else the first load's `id_token` the proxy handed on: pages and layouts. */
	| 'request'
	/**
	 * The `Authorization: Bearer` header only: for a route only the frame's script calls (a poll, say), which is never
	 * a document load and so never carries the first load's token.
	 */
	| 'bearer';

/** Options of `authenticate.optional()`. */
export interface AuthenticateOptions {
	/** Where the session token may come from. Default: `request`. */
	source?: SessionTokenSource;
}

/** The session token was missing or refused; `useOpencalsAction` gets a fresh one and calls once more. */
export interface Unauthorized {
	/** Always false. */
	ok: false;
	/** Always `unauthorized`. */
	error: 'unauthorized';
}

/** The action's `parse` refused its input. The parser's message is not sent to the client. */
export interface InvalidInput {
	/** Always false. */
	ok: false;
	/** Always `invalid_input`. */
	error: 'invalid_input';
}

/** Why an action didn't run. */
export type ActionFailure = Unauthorized | InvalidInput;

/** Turns the client's input into the action's input, throwing on anything else (zod's `.parse` fits). */
export type ActionParser<I> = (input: unknown) => I;

/** An action's body, run with a verified session and parsed input. */
export type ActionHandler<I, R> = (context: AuthenticatedContext, input: I) => Promise<R>;

/** The body of an action without input. */
export type NoInputActionHandler<R> = (context: AuthenticatedContext) => Promise<R>;

/** A server action made by `opencals.action`. */
export type OpencalsAction<I, R> = (input: I) => Promise<R | ActionFailure>;

/** A server action without input made by `opencals.action`. */
export type NoInputAction<R> = () => Promise<R | Unauthorized>;

/** An extension action's body, run with a verified extension session and parsed input. */
export type ExtensionActionHandler<T extends ExtensionTarget, I, R> = (
	context: ExtensionContext<T>,
	input: I,
) => Promise<R>;

/** The body of an extension action without input. */
export type NoInputExtensionActionHandler<T extends ExtensionTarget, R> = (context: ExtensionContext<T>) => Promise<R>;

/** Wraps a server action body with session verification and input parsing. */
export interface ActionFactory {
	/**
	 * Reads the request's `Authorization: Bearer` session token, then parses the input. A missing or refused token
	 * answers `{ ok: false, error: 'unauthorized' }`, and input that `parse` throws on answers `{ ok: false, error:
	 * 'invalid_input' }`; otherwise the action answers what `fn` returns. A token minted for an extension is refused:
	 * extension pages use `action.extension`.
	 *
	 * @example
	 * ```ts
	 * 'use server';
	 * export const rename = opencals.action(z.object({ name: z.string() }).parse, async ({ admin }, { name }) => ...);
	 * ```
	 */
	<I, R>(parse: ActionParser<I>, fn: ActionHandler<I, R>): OpencalsAction<I, R>;
	/** An action without input: only the session is checked. */
	<R>(fn: NoInputActionHandler<R>): NoInputAction<R>;
	/**
	 * A server action of an extension page for `target`. It needs a token minted for an extension of exactly that
	 * target, and refuses any other as `unauthorized`. `fn` gets the record in `extension.selected.id`, from the
	 * token: an id in the input is never the record.
	 *
	 * @example
	 * ```ts
	 * 'use server';
	 * export const saveNote = opencals.action.extension('appointment.details.block', parseNote, async ({ session, extension }, { text }) =>
	 *   writeNote(session.storeId, extension.selected.id, text),
	 * );
	 * ```
	 */
	extension: ExtensionActionFactory;
}

/** `opencals.action.extension`: server actions of extension pages. */
export interface ExtensionActionFactory {
	<T extends ExtensionTarget, I, R>(
		target: T,
		parse: ActionParser<I>,
		fn: ExtensionActionHandler<T, I, R>,
	): OpencalsAction<I, R>;
	/** An extension action without input: only the session and its target are checked. */
	<T extends ExtensionTarget, R>(target: T, fn: NoInputExtensionActionHandler<T, R>): NoInputAction<R>;
}

/** The app's `proxy.ts` handler. */
export type OpencalsProxy = (request: NextRequest) => NextResponse;

/**
 * The member's language. The dashboard opens the app with it (`?locale=de` on the first load), and the head script
 * sends it with every later request of the app's own, so pages, server actions and route handlers all read it here.
 */
export interface MemberLocale {
	/**
	 * The current request's language, as one of the app's `locales`: an exact match, else its base language (`de-AT`
	 * is `de`), else English. Outside `runAction` it reads the request's headers, so it runs in a request only.
	 *
	 * @example
	 * ```ts
	 * // i18n/request.ts
	 * export default getRequestConfig(async () => {
	 *   const locale = await opencals.locale();
	 *   return { locale, messages: (await import(`../messages/${locale}.json`)).default };
	 * });
	 * ```
	 */
	(): Promise<string>;
	/** One of the app's `locales` for a language tag from elsewhere (a stored flow, say), by the same rule. */
	match(value: string | null | undefined): string;
	/**
	 * Runs `fn` with `opencals.locale()` answering `value` (matched by the same rule) inside it: for an answer in a
	 * language the request doesn't carry, such as a consent popup's pages in the language their flow started in.
	 *
	 * @example
	 * ```ts
	 * texts: (locale) => opencals.locale.within(locale, () => consentPopupTexts()),
	 * ```
	 */
	within<T>(value: string | null | undefined, fn: () => T): T;
}

/** What `createOpencalsApp` returns: everything the app's own code calls. */
export interface OpencalsApp {
	/**
	 * The `proxy.ts` handler: sets the frame headers (only the dashboard may frame the app; no Referer), and hands
	 * the first load's `id_token` to `authenticate()`. It never authenticates.
	 */
	proxy: OpencalsProxy;
	/** The session and Admin API access of the current request. */
	authenticate: Authenticate;
	/** Wraps a server action body with session verification and input parsing. */
	action: ActionFactory;
	/** The `POST` handler of the app's webhook URL. */
	webhooks(handlers: WebhookHandlers | WebhookHandler): RouteHandler;
	/** The `POST` handler of the app's compliance URL (`shop/redact`, `customers/redact`). */
	compliance(handler: ComplianceHandler): RouteHandler;
	/** The app's exchanged tokens, for work outside a request's `admin` and for erasing a store. */
	tokens: OpencalsTokens;
	/** The dashboard origin the app is framed by; what `<OpencalsHead>` writes into the head script. */
	dashboardOrigin(): string;
	/** The member's language, one of the app's `locales`. */
	locale: MemberLocale;
}
