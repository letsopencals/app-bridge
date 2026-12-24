/** The app's configuration is missing a value or holds one that can't work. The message says what to set. */
export class OpencalsConfigError extends Error {
	override readonly name = 'OpencalsConfigError';

	constructor(
		message: string,
		/** The environment variable to set, when one would fix it. */
		readonly variable?: string,
	) {
		super(message);
	}
}
