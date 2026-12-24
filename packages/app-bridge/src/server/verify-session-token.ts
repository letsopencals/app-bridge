import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { SessionTokenError } from './errors';
import { EXTENSION_HANDLE, isExtensionTarget } from '../protocol/extension';
import type { SessionClaims, SessionExtensionClaim, SessionLevel, VerifyOptions } from './types';

/** The `typ` header of a dashboard session token. */
export const SESSION_TOKEN_TYPE = 'opencals-session+jwt';

const DEFAULT_CLOCK_TOLERANCE_SEC = 10;
const LEVELS: readonly SessionLevel[] = ['personal', 'store', 'manage'];
/** Three unpadded base64url segments: refuses JSON serialisation, padding and anything else jose might tolerate. */
const COMPACT_JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
/** Dashboard session tokens live 60 s; anything minted for longer is refused, whatever its signature. */
const MAX_LIFETIME_SEC = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT_KEYS = ['h', 'rid', 'tgt'];

// One remote key set per JWKS URL, so its key cache and refetch cooldown are shared across requests.
const keySets = new Map<string, JWTVerifyGetKey>();

function keySetFor(jwksUrl: string): JWTVerifyGetKey {
	let keySet = keySets.get(jwksUrl);
	if (!keySet) {
		keySet = createRemoteJWKSet(new URL(jwksUrl));
		keySets.set(jwksUrl, keySet);
	}
	return keySet;
}

function toSessionTokenError(error: unknown): unknown {
	if (error instanceof errors.JWTExpired) return new SessionTokenError('expired');
	if (error instanceof errors.JWTClaimValidationFailed) {
		if (error.reason === 'missing') return new SessionTokenError('invalid', error.message);
		if (error.claim === 'iss') return new SessionTokenError('wrong_issuer');
		if (error.claim === 'aud') return new SessionTokenError('wrong_audience');
		if (error.claim === 'typ') return new SessionTokenError('wrong_type');
		return new SessionTokenError('invalid', error.message);
	}
	if (
		error instanceof errors.JOSEAlgNotAllowed ||
		error instanceof errors.JOSENotSupported ||
		error instanceof errors.JWSInvalid ||
		error instanceof errors.JWTInvalid ||
		error instanceof errors.JWSSignatureVerificationFailed ||
		error instanceof errors.JWKSNoMatchingKey ||
		error instanceof errors.JWKSMultipleMatchingKeys
	) {
		return new SessionTokenError('invalid', error.message);
	}
	return error;
}

/**
 * Throws when a verify option is empty. jose skips the `iss` and `aud` checks for an empty value, so a missing
 * setting would accept a token minted for any other app.
 *
 * @internal
 */
export function assertVerifyOptions(options: VerifyOptions): void {
	const empty = (['jwksUrl', 'issuer', 'audience'] as const).filter((key) => typeof options?.[key] !== 'string' || options[key].trim() === '');
	if (empty.length > 0) {
		throw new TypeError(`Session token verification is not configured: ${empty.join(', ')} must be set`);
	}
}

/**
 * The `ext` claim, checked whole. A malformed one refuses the token: dropping it would turn a record-bound token
 * into a full-page one.
 */
function extensionClaimFrom(ext: unknown): SessionExtensionClaim {
	const isObject = typeof ext === 'object' && ext !== null && !Array.isArray(ext);
	const claim = (isObject ? ext : {}) as Record<string, unknown>;
	const exactKeys = Object.keys(claim).sort().join() === EXT_KEYS.join();
	const valid =
		isObject &&
		exactKeys &&
		isExtensionTarget(claim.tgt) &&
		typeof claim.h === 'string' &&
		EXTENSION_HANDLE.test(claim.h) &&
		typeof claim.rid === 'string' &&
		UUID.test(claim.rid);
	if (!valid) throw new SessionTokenError('invalid', 'Session token has a malformed extension claim');
	return { tgt: claim.tgt as SessionExtensionClaim['tgt'], h: claim.h as string, rid: claim.rid as string };
}

function claimsFrom(payload: JWTPayload): SessionClaims {
	const p = payload as Record<string, unknown>;
	const strings = ['iss', 'aud', 'sub', 'dest', 'sid', 'jti'] as const;
	const numbers = ['iat', 'nbf', 'exp'] as const;
	if (strings.some((k) => typeof p[k] !== 'string' || p[k] === '') || numbers.some((k) => typeof p[k] !== 'number')) {
		throw new SessionTokenError('invalid', 'Session token claims are missing or malformed');
	}
	const lvl = p.lvl as SessionLevel;
	if (!LEVELS.includes(lvl)) throw new SessionTokenError('invalid', 'Session token has an unknown level');
	if ((p.exp as number) - (p.iat as number) > MAX_LIFETIME_SEC) {
		throw new SessionTokenError('invalid', `Session token lives longer than ${MAX_LIFETIME_SEC} seconds`);
	}
	const claims: SessionClaims = {
		iss: p.iss as string,
		aud: p.aud as string,
		sub: p.sub as string,
		dest: p.dest as string,
		lvl,
		sid: p.sid as string,
		jti: p.jti as string,
		iat: p.iat as number,
		nbf: p.nbf as number,
		exp: p.exp as number,
	};
	if (p.ext !== undefined) claims.ext = extensionClaimFrom(p.ext);
	return claims;
}

/**
 * Verifies a dashboard session token: compact JWS only, ES256 only, `typ` `opencals-session+jwt`, signed by a key
 * from `jwksUrl`, with `iss` and `aud` matching, `exp`/`nbf` within the clock tolerance (10 s by default) and a
 * lifetime (`exp - iat`) of at most 300 s. An `ext` claim, when present, must be exactly `{ tgt, h, rid }` with a
 * known target, a valid handle and a uuid, or the token is refused; a token without one returns no `ext`. Throws
 * `SessionTokenError` for a refused token, a `TypeError` when `jwksUrl`, `issuer` or `audience` is empty, and
 * rethrows errors fetching the JWKS unchanged.
 */
export async function verifySessionToken(token: string, options: VerifyOptions): Promise<SessionClaims> {
	assertVerifyOptions(options);
	if (typeof token !== 'string' || token === '') throw new SessionTokenError('missing');
	if (!COMPACT_JWS.test(token)) throw new SessionTokenError('invalid', 'Session token is not a compact JWS');
	try {
		const { payload } = await jwtVerify(token, keySetFor(options.jwksUrl), {
			algorithms: ['ES256'],
			typ: SESSION_TOKEN_TYPE,
			issuer: options.issuer,
			audience: options.audience,
			clockTolerance: options.clockToleranceSec ?? DEFAULT_CLOCK_TOLERANCE_SEC,
			requiredClaims: ['iss', 'aud', 'sub', 'exp', 'nbf', 'iat', 'jti'],
		});
		return claimsFrom(payload);
	} catch (error) {
		throw toSessionTokenError(error);
	}
}
