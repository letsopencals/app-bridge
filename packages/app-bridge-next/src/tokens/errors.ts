/** Opencals asked the app to slow down (`slow_down`: too many exchanges); retry later, never in a loop. */
export class TokenExchangeRetryableError extends Error {
	override readonly name = 'TokenExchangeRetryableError';
	/** Always `slow_down`. */
	readonly code = 'slow_down';

	constructor(readonly status: number) {
		super('Opencals asked to slow down token exchanges');
	}
}
