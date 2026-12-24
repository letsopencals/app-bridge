import { createAdminClient } from '@opencals/admin-sdk';
import type { TokenKind } from '@opencals/app-bridge/server';
import { OpencalsConfigError } from '../app/errors';
import type { AccessConfig, AdminResult, OpencalsAdmin } from '../app/types';
import type { AppSession } from '../session/types';
import type { AppTokenStore, TokenResult } from '../tokens/types';

export interface AdminOptions {
	session: AppSession;
	tokens: AppTokenStore;
	access: AccessConfig;
	/** `<api>/admin/<version>`. */
	baseUrl: () => string;
}

/**
 * Admin API access for one session. Each client is made on first use and kept, so a page that calls
 * `admin.member()` twice exchanges at most once.
 */
export function createAdmin(options: AdminOptions): OpencalsAdmin {
	const clients = new Map<TokenKind, Promise<AdminResult>>();
	const client = (kind: TokenKind): Promise<AdminResult> => {
		const pending = clients.get(kind) ?? adminClient(options, kind);
		clients.set(kind, pending);
		pending.catch(() => clients.delete(kind));
		return pending;
	};

	return {
		member: () => client('personal'),
		store: () => client('store'),
	};
}

async function adminClient(options: AdminOptions, kind: TokenKind): Promise<AdminResult> {
	if (!options.access[kind]) {
		const method = kind === 'personal' ? 'member' : 'store';
		throw new OpencalsConfigError(
			`admin.${method}() needs access.${kind} in createOpencalsApp(); add it as the app config asks for it`,
		);
	}

	const tokenOf = (): Promise<TokenResult> =>
		kind === 'personal'
			? options.tokens.getMemberToken(options.session)
			: options.tokens.getStoreToken(options.session);
	const first = await tokenOf();

	if (!first.ok) {
		return first;
	}

	let current = first.token;

	/**
	 * Every request carries the current token. A 401 means Opencals no longer accepts it (revoked, superseded): the
	 * token that request carried is forgotten, a fresh one got, and the request sent once more. Only the token the
	 * request was sent with is forgotten, so a 401 that arrives after a concurrent request already got a fresh token
	 * reuses that token instead of exchanging again.
	 */
	const fetchWithToken: typeof fetch = async (input, init) => {
		const request = new Request(input, init);
		const retry = request.clone();
		const sent = current;
		request.headers.set('authorization', `Bearer ${sent.accessToken}`);
		const response = await fetch(request);

		if (response.status !== 401) {
			return response;
		}

		await sent.invalidate();
		const fresh = await tokenOf();

		if (!fresh.ok) {
			return response;
		}

		current = fresh.token;
		retry.headers.set('authorization', `Bearer ${fresh.token.accessToken}`);

		return fetch(retry);
	};

	return {
		ok: true,
		client: createAdminClient({ token: current.accessToken, baseUrl: options.baseUrl(), fetch: fetchWithToken }),
	};
}
