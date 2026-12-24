import type { OpencalsLogger } from '../app/types';
import type { RouteHandler } from '../webhooks/types';
import { describeError } from './describe-error';
import { json } from './json';

/**
 * Runs a route and turns anything thrown (configuration that can't be read, storage down) into a logged 500, which
 * Opencals retries for its own calls. Logs the error's name and code, never its message.
 */
export function guardedRoute(
	name: string,
	log: OpencalsLogger,
	run: (request: Request) => Promise<Response>,
	failure: () => Response = () => json(500, { error: 'temporarily_unavailable' }),
): RouteHandler {
	return async (request) => {
		try {
			return await run(request);
		} catch (error) {
			log('error', `${name}_failed`, describeError(error));
			return failure();
		}
	};
}
