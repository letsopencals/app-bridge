import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const ISSUER = 'https://api.test';
export const CLIENT_ID = 'client-1';

/** A local JWKS on 127.0.0.1 and an ES256 key that signs session tokens the way the backend does. */
export class TestIssuer {
	private readonly kid = `kid-${randomUUID()}`;
	private readonly privateKey: KeyObject;
	private readonly server: Server;
	jwksUrl = '';

	constructor() {
		const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
		const jwk = { ...publicKey.export({ format: 'jwk' }), kid: this.kid, alg: 'ES256', use: 'sig' };

		this.privateKey = privateKey;
		this.server = createServer((_request, response) => {
			response.writeHead(200, { 'content-type': 'application/json' });
			response.end(JSON.stringify({ keys: [jwk] }));
		});
	}

	async start(): Promise<void> {
		await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
		this.jwksUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/oauth/jwks`;
	}

	async stop(): Promise<void> {
		await new Promise<void>((resolve) => this.server.close(() => resolve()));
	}

	/** A compact ES256 JWS with `typ` `opencals-session+jwt`; `claims` override the defaults. */
	token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}): string {
		const iat = Math.floor(Date.now() / 1000);
		const payload = {
			iss: ISSUER,
			aud: CLIENT_ID,
			sub: 'user-1',
			dest: 'store-1',
			lvl: 'manage',
			sid: 'sid-1',
			jti: randomUUID(),
			iat,
			nbf: iat,
			exp: iat + 60,
			...claims,
		};
		const head = { alg: 'ES256', typ: 'opencals-session+jwt', kid: this.kid, ...header };
		const signingInput = `${encode(head)}.${encode(payload)}`;
		const signature = sign('sha256', Buffer.from(signingInput), {
			key: this.privateKey,
			dsaEncoding: 'ieee-p1363',
		});

		return `${signingInput}.${signature.toString('base64url')}`;
	}
}

function encode(value: unknown): string {
	return Buffer.from(JSON.stringify(value)).toString('base64url');
}
