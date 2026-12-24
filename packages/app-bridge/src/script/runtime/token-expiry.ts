/**
 * The token's expiry on the local clock: receipt time plus its lifetime (`exp - iat`), so a device clock that is off
 * neither keeps sending an expired token nor asks for a new one on every fetch. 0, meaning refresh before use, when
 * the token can't be read or lacks `exp` or `iat`.
 */
export function localExpiryOf(jwt: string): number {
	try {
		let part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
		while (part.length % 4) part += '=';
		const claims = JSON.parse(atob(part)) as { exp?: unknown; iat?: unknown };
		if (typeof claims.exp !== 'number' || typeof claims.iat !== 'number') return 0;
		return Date.now() + (claims.exp - claims.iat) * 1000;
	} catch {
		return 0;
	}
}
