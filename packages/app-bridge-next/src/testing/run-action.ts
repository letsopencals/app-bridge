import { AsyncLocalStorage } from 'node:async_hooks';
import { installGivenRequestReader, type GivenRequest } from '../internal/given-session';
import type { RunActionOptions } from './types';

/** The session and language `runAction` hands the action, for the calls made inside it. */
const givenRequests = new AsyncLocalStorage<GivenRequest>();
installGivenRequestReader(() => givenRequests.getStore());

/**
 * Calls a server action made by `opencals.action` as the given session would, outside Next: the action skips
 * reading the request's token and runs with `options.session`, then parses `input` as it would a client's. Inside it,
 * `opencals.locale()` answers `options.locale` (matched to the app's locales), else English.
 *
 * @example
 * ```ts
 * const result = await runAction(saveNote, { appointmentId: 'a1', note: 'Hi' }, { session });
 * ```
 */
export function runAction<A extends unknown[], R>(
	action: (...args: A) => Promise<R>,
	input: A[0],
	options: RunActionOptions,
): Promise<R> {
	return givenRequests.run({ session: options.session, locale: options.locale }, () =>
		action(...([input] as unknown as A)),
	);
}
