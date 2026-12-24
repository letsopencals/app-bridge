import { OpencalsConfigError } from '../app/errors';

/** What may be logged about an error. */
export type ErrorDescription = {
	error: string;
	code?: string;
	status?: number;
	/** For configuration errors: the environment variable to set. A name, never a value. */
	variable?: string;
};

/**
 * What may be logged about an error: its class name, plus a stable `code` and HTTP `status` when it carries them,
 * and for a configuration error the variable to set. Never the message: messages from providers, Opencals or the
 * network can echo tokens, codes or emails.
 */
export function describeError(error: unknown): ErrorDescription {
	if (!(error instanceof Error)) {
		return { error: 'unknown' };
	}

	const { code, status } = error as { code?: unknown; status?: unknown };
	const variable = error instanceof OpencalsConfigError ? error.variable : undefined;

	return {
		error: error.name,
		...(typeof code === 'string' ? { code } : {}),
		...(typeof status === 'number' ? { status } : {}),
		...(variable ? { variable } : {}),
	};
}
