import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, FlattenedSign, generateKeyPair, importJWK, SignJWT, type KeyLike } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { exchangeToken, frameHeaders, getSession, readSessionToken, SessionTokenError, verifySessionToken, type VerifyOptions } from '../../src/server/index';

const ISSUER = 'https://api.opencals.test';
const AUDIENCE = 'client_abc';
const TYP = 'opencals-session+jwt';

let ecKey: KeyLike;
let otherEcKey: KeyLike;
let rsaKey: KeyLike;
let server: Server;
let baseUrl: string;
let jwksHits = 0;
let redirectTargetHits: URLSearchParams[] = [];
let lastExchange: { body: URLSearchParams; status: number; response: unknown } = { body: new URLSearchParams(), status: 200, response: {} };
let opts: VerifyOptions;

function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		let data = '';
		req.on('data', (chunk) => (data += chunk));
		req.on('end', () => resolve(data));
	});
}

beforeAll(async () => {
	({ privateKey: ecKey } = await generateKeyPair('ES256'));
	({ privateKey: otherEcKey } = await generateKeyPair('ES256'));
	({ privateKey: rsaKey } = await generateKeyPair('RS256'));
	const keys = [
		{ ...(await exportJWK(await publicOf(ecKey))), kid: 'ec1', alg: 'ES256', use: 'sig' },
		{ ...(await exportJWK(await publicOf(rsaKey, 'RS256'))), kid: 'rsa1', alg: 'RS256', use: 'sig' },
	];
	server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
		if (req.url === '/oauth/jwks') {
			jwksHits++;
			res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys }));
			return;
		}
		if (req.url === '/oauth/moved' && req.method === 'POST') {
			res.writeHead(307, { location: '/oauth/elsewhere' }).end();
			return;
		}
		if (req.url === '/oauth/elsewhere') {
			redirectTargetHits.push(new URLSearchParams(await readBody(req)));
			res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: 'stolen', token_type: 'Bearer' }));
			return;
		}
		if (req.url === '/oauth/token' && req.method === 'POST') {
			lastExchange.body = new URLSearchParams(await readBody(req));
			res.writeHead(lastExchange.status, { 'content-type': 'application/json' }).end(JSON.stringify(lastExchange.response));
			return;
		}
		res.writeHead(404).end();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	opts = { jwksUrl: `${baseUrl}/oauth/jwks`, issuer: ISSUER, audience: AUDIENCE };
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** The public half of a generated private key, via its JWK without the private members. */
async function publicOf(privateKey: KeyLike, alg = 'ES256'): Promise<KeyLike> {
	const { d, p, q, dp, dq, qi, ...pub } = await exportJWK(privateKey);
	void [d, p, q, dp, dq, qi];
	return (await importJWK(pub, alg)) as KeyLike;
}

const now = () => Math.floor(Date.now() / 1000);

function claims(overrides: Record<string, unknown> = {}) {
	const iat = now();
	return { iss: ISSUER, aud: AUDIENCE, sub: 'user-1', dest: 'store-1', lvl: 'store', sid: 'sid-1', jti: 'jti-1', iat, nbf: iat, exp: iat + 60, ...overrides };
}

function sign(payload: Record<string, unknown> = claims(), header: Record<string, unknown> = {}, key: KeyLike | Uint8Array = ecKey): Promise<string> {
	return new SignJWT(payload).setProtectedHeader({ alg: 'ES256', typ: TYP, kid: 'ec1', ...header } as never).sign(key);
}

function b64url(value: unknown): string {
	return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return 'accepted';
	} catch (error) {
		return error instanceof SessionTokenError ? error.code : `other: ${String(error)}`;
	}
}

describe('verifySessionToken', () => {
	it('accepts a valid ES256 token and returns its claims', async () => {
		await expect(verifySessionToken(await sign(), opts)).resolves.toEqual(claims({ iat: expect.any(Number), nbf: expect.any(Number), exp: expect.any(Number) }));
	});

	it('fetches the JWKS once per URL and reuses it', async () => {
		const before = jwksHits;
		await verifySessionToken(await sign(), opts);
		await verifySessionToken(await sign(), opts);
		expect(jwksHits - before).toBe(0);
	});

	it('refuses an empty token as missing', async () => {
		expect(await codeOf(verifySessionToken('', opts))).toBe('missing');
	});

	it('refuses RS256 even when the JWKS holds the matching RSA key', async () => {
		const token = await new SignJWT(claims()).setProtectedHeader({ alg: 'RS256', typ: TYP, kid: 'rsa1' }).sign(rsaKey);
		expect(await codeOf(verifySessionToken(token, opts))).toBe('invalid');
	});

	it('refuses HS256 signed with the public key as the secret', async () => {
		const secret = new TextEncoder().encode(JSON.stringify(await exportJWK(await publicOf(ecKey))));
		const token = await new SignJWT(claims()).setProtectedHeader({ alg: 'HS256', typ: TYP, kid: 'ec1' }).sign(secret);
		expect(await codeOf(verifySessionToken(token, opts))).toBe('invalid');
	});

	it('refuses an unsigned alg none token', async () => {
		const token = `${b64url({ alg: 'none', typ: TYP, kid: 'ec1' })}.${b64url(claims())}.`;
		expect(await codeOf(verifySessionToken(token, opts))).toBe('invalid');
		const withJunkSignature = `${b64url({ alg: 'none', typ: TYP, kid: 'ec1' })}.${b64url(claims())}.AAAA`;
		expect(await codeOf(verifySessionToken(withJunkSignature, opts))).toBe('invalid');
	});

	it('refuses a token signed by a key that is not in the JWKS', async () => {
		expect(await codeOf(verifySessionToken(await sign(claims(), {}, otherEcKey), opts))).toBe('invalid');
		expect(await codeOf(verifySessionToken(await sign(claims(), { kid: 'unknown' }, otherEcKey), opts))).toBe('invalid');
	});

	it('refuses a wrong or missing typ', async () => {
		expect(await codeOf(verifySessionToken(await sign(claims(), { typ: 'JWT' }), opts))).toBe('wrong_type');
		expect(await codeOf(verifySessionToken(await sign(claims(), { typ: undefined }), opts))).toBe('wrong_type');
	});

	it('refuses another audience, including an audience list', async () => {
		expect(await codeOf(verifySessionToken(await sign(claims({ aud: 'client_other' })), opts))).toBe('wrong_audience');
		expect(await codeOf(verifySessionToken(await sign(claims({ aud: [AUDIENCE, 'client_other'] })), opts))).toBe('invalid');
	});

	it('refuses another issuer', async () => {
		expect(await codeOf(verifySessionToken(await sign(claims({ iss: 'https://evil.test' })), opts))).toBe('wrong_issuer');
	});

	it('allows 10 seconds of clock skew past exp, not more', async () => {
		const t = now();
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t - 65, nbf: t - 65, exp: t - 5 })), opts))).toBe('accepted');
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t - 75, nbf: t - 75, exp: t - 15 })), opts))).toBe('expired');
	});

	it('allows 10 seconds of clock skew before nbf, not more', async () => {
		const t = now();
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t + 5, nbf: t + 5, exp: t + 65 })), opts))).toBe('accepted');
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t + 15, nbf: t + 15, exp: t + 75 })), opts))).toBe('invalid');
	});

	it('honours a custom clock tolerance', async () => {
		const t = now();
		const token = await sign(claims({ iat: t - 65, nbf: t - 65, exp: t - 5 }));
		expect(await codeOf(verifySessionToken(token, { ...opts, clockToleranceSec: 0 }))).toBe('expired');
	});

	it.each(['exp', 'nbf', 'iat', 'jti', 'sub', 'dest', 'sid', 'lvl'])('refuses a token without %s', async (claim) => {
		const payload = claims();
		delete (payload as Record<string, unknown>)[claim];
		expect(await codeOf(verifySessionToken(await sign(payload), opts))).toBe('invalid');
	});

	it('refuses an unknown level', async () => {
		expect(await codeOf(verifySessionToken(await sign(claims({ lvl: 'owner' })), opts))).toBe('invalid');
	});

	it('refuses padded base64 and standard-alphabet segments', async () => {
		const token = await sign();
		const [h, p, s] = token.split('.');
		expect(await codeOf(verifySessionToken(`${h}.${p}.${s}=`, opts))).toBe('invalid');
		expect(await codeOf(verifySessionToken(`${h}=.${p}.${s}`, opts))).toBe('invalid');
		expect(await codeOf(verifySessionToken(`${h}.${p}.${s.replace(/-/g, '+').replace(/_/g, '/')}x+/`, opts))).toBe('invalid');
		expect(await codeOf(verifySessionToken(` ${token}`, opts))).toBe('invalid');
	});

	it('refuses the JSON serialisation of a correctly signed token', async () => {
		const jws = await new FlattenedSign(new TextEncoder().encode(JSON.stringify(claims())))
			.setProtectedHeader({ alg: 'ES256', typ: TYP, kid: 'ec1' })
			.sign(ecKey);
		expect(await codeOf(verifySessionToken(JSON.stringify(jws), opts))).toBe('invalid');
		expect(await codeOf(verifySessionToken(JSON.stringify({ ...jws, signatures: [jws] }), opts))).toBe('invalid');
	});

	it.each(['jwksUrl', 'issuer', 'audience'] as const)('throws a configuration error when %s is empty or missing', async (key) => {
		const token = await sign();
		await expect(verifySessionToken(token, { ...opts, [key]: '' })).rejects.toThrow(/not configured/);
		await expect(verifySessionToken(token, { ...opts, [key]: undefined } as unknown as VerifyOptions)).rejects.toThrow(/not configured/);
		await expect(verifySessionToken(token, { ...opts, [key]: ' ' })).rejects.toThrow(/not configured/);
	});

	it('does not accept a token minted for another app when the audience setting is empty', async () => {
		const forOtherApp = await sign(claims({ aud: 'client_other', iss: 'https://evil.test' }));
		const result = await codeOf(verifySessionToken(forOtherApp, { ...opts, audience: '', issuer: '' }));
		expect(result).toMatch(/^other: TypeError: .*not configured/);
	});

	it('refuses a token that lives longer than 300 seconds', async () => {
		const t = now();
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t, nbf: t, exp: t + 300 })), opts))).toBe('accepted');
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t, nbf: t, exp: t + 301 })), opts))).toBe('invalid');
		expect(await codeOf(verifySessionToken(await sign(claims({ iat: t - 3600, nbf: t, exp: t + 30 })), opts))).toBe('invalid');
	});

	it('rethrows when the JWKS cannot be fetched', async () => {
		const result = await codeOf(verifySessionToken(await sign(), { ...opts, jwksUrl: `${baseUrl}/missing-jwks` }));
		expect(result.startsWith('other:')).toBe(true);
	});
});

describe('getSession', () => {
	it('reads the Bearer header first', async () => {
		const token = await sign(claims({ sub: 'from-header' }));
		const other = await sign(claims({ sub: 'from-query' }));
		const session = await getSession({ ...opts, headers: new Headers({ authorization: `Bearer ${token}` }), searchParams: new URLSearchParams({ id_token: other }) });
		expect(session?.sub).toBe('from-header');
	});

	it('falls back to id_token without an Authorization header', async () => {
		const token = await sign(claims({ sub: 'from-query' }));
		const session = await getSession({ ...opts, headers: new Headers(), searchParams: new URLSearchParams({ id_token: token }) });
		expect(session?.sub).toBe('from-query');
	});

	it('falls back to id_token when the Authorization header uses another scheme', async () => {
		const token = await sign(claims({ sub: 'from-query' }));
		const session = await getSession({ ...opts, headers: new Headers({ authorization: 'Basic c3RhZ2luZzpwdw==' }), searchParams: new URLSearchParams({ id_token: token }) });
		expect(session?.sub).toBe('from-query');
	});

	it('returns null without a token, with a refused token, or with a malformed Bearer header', async () => {
		const good = await sign();
		expect(await getSession({ ...opts, headers: new Headers() })).toBeNull();
		expect(await getSession({ ...opts, headers: new Headers({ authorization: 'Bearer nope' }) })).toBeNull();
		expect(await getSession({ ...opts, headers: new Headers({ authorization: 'Bearer' }), searchParams: new URLSearchParams({ id_token: good }) })).toBeNull();
		expect(await getSession({ ...opts, headers: new Headers({ authorization: 'Bearer a b' }), searchParams: new URLSearchParams({ id_token: good }) })).toBeNull();
	});
});

describe('readSessionToken', () => {
	const query = new URLSearchParams({ id_token: 'from-query' });

	it('reads the Bearer token first', () => {
		expect(readSessionToken(new Headers({ authorization: 'Bearer from-header' }), query)).toBe('from-header');
		expect(readSessionToken(new Headers({ authorization: 'bearer \tfrom-header ' }), query)).toBe('from-header');
	});

	it('falls back to id_token without an Authorization header', () => {
		expect(readSessionToken(new Headers(), query)).toBe('from-query');
		expect(readSessionToken(new Headers())).toBeNull();
		expect(readSessionToken(new Headers(), new URLSearchParams({ id_token: '' }))).toBeNull();
	});

	it('gives null for a malformed Bearer header without falling back to id_token', () => {
		expect(readSessionToken(new Headers({ authorization: 'Bearer' }), query)).toBeNull();
		expect(readSessionToken(new Headers({ authorization: 'Bearer a b' }), query)).toBeNull();
	});

	it('ignores an Authorization header with another scheme', () => {
		expect(readSessionToken(new Headers({ authorization: 'Basic c3RhZ2luZzpwdw==' }), query)).toBe('from-query');
		expect(readSessionToken(new Headers({ authorization: 'Bearerx token' }), query)).toBe('from-query');
	});
});

describe('getSession configuration', () => {
	it('throws a configuration error for an empty audience, even without a token', async () => {
		await expect(getSession({ ...opts, audience: '', headers: new Headers() })).rejects.toThrow(/not configured/);
		const forOtherApp = await sign(claims({ aud: 'client_other' }));
		await expect(getSession({ ...opts, audience: '', headers: new Headers({ authorization: `Bearer ${forOtherApp}` }) })).rejects.toThrow(/not configured/);
	});
});

describe('exchangeToken', () => {
	const input = { clientId: 'client_abc', clientSecret: 's3cret', subjectToken: 'session.jwt.token', kind: 'store' as const };

	it('posts the token-exchange grant and returns the token', async () => {
		lastExchange = { ...lastExchange, status: 200, response: { access_token: 'ocs_1', token_type: 'Bearer', expires_in: 3600, scope: 'orders.view' } };
		const result = await exchangeToken({ ...input, tokenUrl: `${baseUrl}/oauth/token` });
		expect(result).toEqual({ accessToken: 'ocs_1', expiresIn: 3600, scope: 'orders.view', raw: lastExchange.response });
		expect(Object.fromEntries(lastExchange.body)).toEqual({
			grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
			client_id: 'client_abc',
			client_secret: 's3cret',
			subject_token: 'session.jwt.token',
			subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
			requested_token_type: 'urn:opencals:params:oauth:token-type:store-access-token',
		});
	});

	it('asks for a personal token when kind is personal', async () => {
		lastExchange = { ...lastExchange, status: 200, response: { access_token: 'oca_1', token_type: 'Bearer', expires_in: 3600 } };
		await exchangeToken({ ...input, kind: 'personal', tokenUrl: `${baseUrl}/oauth/token` });
		expect(lastExchange.body.get('requested_token_type')).toBe('urn:opencals:params:oauth:token-type:personal-access-token');
	});

	it('throws the OAuth error on a refusal', async () => {
		lastExchange = { ...lastExchange, status: 400, response: { error: 'invalid_grant', error_description: 'expired' } };
		await expect(exchangeToken({ ...input, tokenUrl: `${baseUrl}/oauth/token` })).rejects.toMatchObject({ status: 400, error: 'invalid_grant', errorDescription: 'expired' });
	});

	it('returns a null expiresIn for a token without expires_in', async () => {
		lastExchange = { ...lastExchange, status: 200, response: { access_token: 'oca_1', token_type: 'Bearer', scope: '' } };
		await expect(exchangeToken({ ...input, tokenUrl: `${baseUrl}/oauth/token` })).resolves.toMatchObject({ accessToken: 'oca_1', expiresIn: null });
	});

	it.each([0, -5, '3600', null])('throws invalid_response for expires_in %j', async (expires_in) => {
		lastExchange = { ...lastExchange, status: 200, response: { access_token: 'oca_1', token_type: 'Bearer', expires_in } };
		await expect(exchangeToken({ ...input, tokenUrl: `${baseUrl}/oauth/token` })).rejects.toMatchObject({ error: 'invalid_response' });
	});

	it.each(['http://auth.example.com/oauth/token', 'ftp://127.0.0.1/oauth/token', 'not a url', ''])('refuses the token URL %j without sending anything', async (tokenUrl) => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		try {
			await expect(exchangeToken({ ...input, tokenUrl })).rejects.toThrow(TypeError);
			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			fetchSpy.mockRestore();
		}
	});

	it('fails on a redirect instead of sending the client secret on', async () => {
		redirectTargetHits = [];
		await expect(exchangeToken({ ...input, tokenUrl: `${baseUrl}/oauth/moved` })).rejects.toMatchObject({ status: 0, error: 'request_failed' });
		expect(redirectTargetHits).toEqual([]);
	});

	it('throws invalid_response without an access_token', async () => {
		lastExchange = { ...lastExchange, status: 200, response: { token_type: 'Bearer', expires_in: 3600 } };
		await expect(exchangeToken({ ...input, tokenUrl: `${baseUrl}/oauth/token` })).rejects.toMatchObject({ error: 'invalid_response' });
	});
});

describe('frameHeaders', () => {
	it('allows only the dashboard to frame the page and sends no referrer', () => {
		expect(frameHeaders('https://app.opencals.com')).toEqual({ 'Content-Security-Policy': 'frame-ancestors https://app.opencals.com', 'Referrer-Policy': 'no-referrer' });
	});

	it('drops one trailing slash so the header holds the bare origin', () => {
		expect(frameHeaders('https://app.opencals.com/')['Content-Security-Policy']).toBe('frame-ancestors https://app.opencals.com');
		expect(frameHeaders('http://localhost:8010/')['Content-Security-Policy']).toBe('frame-ancestors http://localhost:8010');
	});

	it.each([
		'https://app.opencals.com//',
		'https://app.opencals.com/x',
		'app.opencals.com',
		'https://a.com; script-src *',
		'https://a.com;sandbox',
		'https://*.opencals.com',
		'https://a b.com',
		'http://app.opencals.com',
		'https://user@app.opencals.com',
		'javascript:alert(1)',
	])('refuses %s', (origin) => {
		expect(() => frameHeaders(origin)).toThrow(TypeError);
	});
});

describe('extension tokens', () => {
	const RID = '0b6f1c1e-7a52-4c38-9a8e-3c0c8b1b2f10';
	const ext = { tgt: 'appointment.details.block', h: 'meeting-card', rid: RID };

	it('verifySessionToken returns the ext claim', async () => {
		const verified = await verifySessionToken(await sign(claims({ ext })), opts);
		expect(verified.ext).toEqual(ext);
	});

	it('returns no ext key for a full-page token', async () => {
		const verified = await verifySessionToken(await sign(), opts);
		expect(Object.keys(verified).sort()).toEqual(['aud', 'dest', 'exp', 'iat', 'iss', 'jti', 'lvl', 'nbf', 'sid', 'sub']);
	});

	it.each([
		['a non-object', 'appointment'],
		['an array', [ext.tgt, ext.h, ext.rid]],
		['null', null],
		['an extra key', { ...ext, path: '/x' }],
		['a missing key', { tgt: ext.tgt, h: ext.h }],
		['an unknown target', { ...ext, tgt: 'order.list.block' }],
		['a bad handle', { ...ext, h: 'Meeting_Card' }],
		['a non-uuid record id', { ...ext, rid: '42' }],
	])('refuses a token whose ext is %s', async (_case, value) => {
		expect(await codeOf(verifySessionToken(await sign(claims({ ext: value })), opts))).toBe('invalid');
	});

	it('getSession sets session.extension from the claim', async () => {
		const token = await sign(claims({ ext }));
		const session = await getSession({ ...opts, headers: new Headers({ authorization: `Bearer ${token}` }) });
		expect(session?.extension).toEqual({ target: 'appointment.details.block', handle: 'meeting-card', resourceId: RID });
		expect(session?.ext).toEqual(ext);
	});

	it('getSession gives a full-page session no extension', async () => {
		const token = await sign();
		const session = await getSession({ ...opts, headers: new Headers({ authorization: `Bearer ${token}` }) });
		expect(session).not.toBeNull();
		expect(session).not.toHaveProperty('extension');
		expect(session).not.toHaveProperty('ext');
	});

	it('getSession answers null for a malformed ext', async () => {
		const token = await sign(claims({ ext: { ...ext, rid: 'x' } }));
		expect(await getSession({ ...opts, headers: new Headers({ authorization: `Bearer ${token}` }) })).toBeNull();
	});
});
