import { compact, isPlain, optionalBoolean } from '../internal/fields';
import { normalisedPath } from './path';
import type { NavigatePayload } from './types';

/**
 * A `navigate` payload, which both sides send: a normalised path and an optional `replace` flag.
 *
 * @internal
 */
export function parseNavigatePayload(p: unknown): NavigatePayload | null {
	if (!isPlain(p)) return null;
	const path = normalisedPath(p.path);
	const replace = optionalBoolean(p.replace);
	if (path === null || replace === null) return null;
	return compact({ path, replace });
}
