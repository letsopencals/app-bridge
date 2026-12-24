import type { SessionTokenErrorCode } from './types';

/** Why a session token was refused. Anything else (JWKS unreachable, bad JWKS) is thrown as-is. */
export class SessionTokenError extends Error {
	/** The reason for the refusal. */
	readonly code: SessionTokenErrorCode;

	constructor(code: SessionTokenErrorCode, message?: string) {
		super(message ?? `Session token refused: ${code}`);
		this.name = 'SessionTokenError';
		this.code = code;
	}
}

/** The token endpoint refused the exchange or answered with something that is not a token response. */
export class TokenExchangeError extends Error {
	/** HTTP status, or 0 when the request did not get a response. */
	readonly status: number;
	/** The OAuth `error` (RFC 6749 section 5.2), or `invalid_response` when the body is not a usable token response. */
	readonly error: string;
	/** The OAuth `error_description`, when the endpoint sent one. */
	readonly errorDescription?: string;

	constructor(status: number, error: string, errorDescription?: string) {
		super(`Token exchange failed (${status}): ${error}${errorDescription ? ` - ${errorDescription}` : ''}`);
		this.name = 'TokenExchangeError';
		this.status = status;
		this.error = error;
		this.errorDescription = errorDescription;
	}
}
