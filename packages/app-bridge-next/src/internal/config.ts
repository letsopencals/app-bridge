import { randomBytes } from 'node:crypto';
import { ADMIN_API_VERSION } from '@opencals/admin-sdk';
import { frameHeaders, type VerifyOptions } from '@opencals/app-bridge/server';
import { OpencalsConfigError } from '../app/errors';
import type { OpencalsAppConfig, OpencalsLogger, SecretSource } from '../app/types';
import { EnvelopeCipher } from '../storage/envelope/envelope-cipher';
import { LocalDataKeyProvider } from '../storage/envelope/local-data-key-provider';
import type { TokenCipher } from '../storage/types';
import { once } from './once';

const APP_HANDLE = /^[a-z0-9][a-z0-9-]*$/;
/** Where the development token key is kept for the whole process. */
const DEVELOPMENT_KEY = Symbol.for('@opencals/app-bridge-next/development-token-key');

type Env = Record<string, string | undefined>;

/** What every request needs: who the app is, and how to verify its session tokens. */
export interface CoreConfig {
	appHandle: string;
	dashboardOrigin: string;
	apiUrl: string;
	adminBaseUrl: string;
	verify: VerifyOptions;
}

/** What exchanging and keeping Admin API tokens needs. */
export interface TokenConfig {
	tokenUrl: string;
	clientId: string;
	clientSecret: string;
	cipher: TokenCipher;
}

/**
 * Reads the configuration in groups, each once, at its first use: the core on the first request, tokens on the
 * first exchange, webhook secrets on the first delivery. A failed read is not kept, so fixing the environment and
 * retrying works without a restart in development.
 */
export interface ConfigReader {
	core(): CoreConfig;
	tokens(): Promise<TokenConfig>;
	webhookSecrets(): Promise<readonly string[]>;
}

export function createConfigReader(
	config: OpencalsAppConfig,
	log: OpencalsLogger,
	env: Env = process.env,
): ConfigReader {
	return {
		core: once(() => readCore(config, env)),
		tokens: once(() => readTokens(config, env, log)),
		webhookSecrets: once(() => readWebhookSecrets(config, env)),
	};
}

function readCore(config: OpencalsAppConfig, env: Env): CoreConfig {
	if (!APP_HANDLE.test(config.appHandle ?? '')) {
		throw new OpencalsConfigError(
			`createOpencalsApp: appHandle must be lower-case letters, digits and hyphens, got ${JSON.stringify(config.appHandle)}`,
		);
	}

	const apiUrl = baseUrl(required(config.apiUrl, env, 'OPENCALS_API_URL', 'apiUrl'), 'OPENCALS_API_URL');
	const clientId = required(config.clientId, env, 'OPENCALS_CLIENT_ID', 'clientId');

	return {
		appHandle: config.appHandle,
		dashboardOrigin: dashboardOrigin(config, env),
		apiUrl,
		adminBaseUrl: `${apiUrl}/admin/${ADMIN_API_VERSION}`,
		verify: {
			issuer: config.issuer ?? (env.OPENCALS_ISSUER || apiUrl),
			jwksUrl: config.jwksUrl ?? (env.OPENCALS_JWKS_URL || `${apiUrl}/oauth/jwks`),
			audience: clientId,
		},
	};
}

async function readTokens(config: OpencalsAppConfig, env: Env, log: OpencalsLogger): Promise<TokenConfig> {
	const { apiUrl } = readCore(config, env);
	const clientSecret = config.clientSecret === undefined ? undefined : await read(config.clientSecret);

	return {
		tokenUrl: config.tokenUrl ?? (env.OPENCALS_TOKEN_URL || `${apiUrl}/oauth/token`),
		clientId: required(config.clientId, env, 'OPENCALS_CLIENT_ID', 'clientId'),
		clientSecret: required(clientSecret, env, 'OPENCALS_CLIENT_SECRET', 'clientSecret'),
		cipher: configuredCipher(config) ?? localCipher(env, log),
	};
}

async function readWebhookSecrets(config: OpencalsAppConfig, env: Env): Promise<readonly string[]> {
	const configured = config.webhookSecrets === undefined ? undefined : await read(config.webhookSecrets);
	const secrets = (configured ?? [env.OPENCALS_WEBHOOK_SECRET, env.OPENCALS_WEBHOOK_SECRET_PREVIOUS]).filter(
		(secret): secret is string => !!secret,
	);

	if (secrets.length === 0) {
		throw missing('OPENCALS_WEBHOOK_SECRET', 'webhookSecrets');
	}

	return secrets;
}

/**
 * The dashboard origin, required everywhere: no local dashboard is the same for every developer. Checked by the
 * bridge's own origin rules (the ones its head script and frame headers use).
 */
function dashboardOrigin(config: OpencalsAppConfig, env: Env): string {
	const url = required(config.dashboardUrl, env, 'OPENCALS_DASHBOARD_URL', 'dashboardUrl');

	try {
		frameHeaders(url);
	} catch (error) {
		throw new OpencalsConfigError(`OPENCALS_DASHBOARD_URL: ${(error as Error).message}`, 'OPENCALS_DASHBOARD_URL');
	}

	return new URL(url).origin;
}

/** The app's own cipher, built now when it was given as a function. */
function configuredCipher(config: OpencalsAppConfig): TokenCipher | undefined {
	return typeof config.cipher === 'function' ? config.cipher() : config.cipher;
}

/** The local-key cipher: the key from `OPENCALS_TOKEN_KEY`, or in development a random one for this server. */
function localCipher(env: Env, log: OpencalsLogger): TokenCipher {
	const value = env.OPENCALS_TOKEN_KEY;

	if (!value) {
		if (isProduction(env)) {
			throw missing('OPENCALS_TOKEN_KEY', 'cipher');
		}

		log('warn', 'token_key_missing', { effect: 'stored tokens last until the server restarts' });
		return new EnvelopeCipher(new LocalDataKeyProvider(developmentKey()));
	}

	return new EnvelopeCipher(new LocalDataKeyProvider(tokenKey(value)));
}

/**
 * A random key made once per server process. Next loads the app's config once per bundle (the proxy, pages, route
 * handlers); a key per bundle would leave each unable to read the tokens the others stored.
 */
function developmentKey(): Uint8Array {
	const shared = globalThis as { [DEVELOPMENT_KEY]?: Uint8Array };

	return (shared[DEVELOPMENT_KEY] ??= randomBytes(32));
}

/** 32 bytes, as 64 hex digits or base64 (standard or URL-safe). */
function tokenKey(value: string): Uint8Array {
	const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');

	if (key.byteLength !== 32) {
		throw new OpencalsConfigError(
			'OPENCALS_TOKEN_KEY must be 32 random bytes, as 64 hex digits or base64 (openssl rand -base64 32)',
			'OPENCALS_TOKEN_KEY',
		);
	}

	return key;
}

function required(value: string | undefined, env: Env, variable: string, option: string): string {
	const resolved = value ?? env[variable];

	if (!resolved) {
		throw missing(variable, option);
	}

	return resolved;
}

/** An http(s) URL without a trailing slash, so paths can be appended. */
function baseUrl(value: string, variable: string): string {
	let url: URL;

	try {
		url = new URL(value);
	} catch {
		throw new OpencalsConfigError(`${variable} is not a URL`, variable);
	}

	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new OpencalsConfigError(`${variable} must be an http(s) URL`, variable);
	}

	return value.replace(/\/+$/, '');
}

function missing(variable: string, option: string): OpencalsConfigError {
	return new OpencalsConfigError(
		`${variable} is not set: set it, or pass ${option} to createOpencalsApp()`,
		variable,
	);
}

function isProduction(env: Env): boolean {
	return env.NODE_ENV === 'production';
}

function read<T>(source: SecretSource<T>): T | Promise<T> {
	return typeof source === 'function' ? (source as () => T | Promise<T>)() : source;
}
