/*
 * Building blocks for validating untrusted message payloads. Each returns the accepted value, or null when the
 * value is refused; the optional variants also return undefined for a field that was left out.
 */

export const MAX_ID = 128;
export const MAX_PATH = 2048;
export const MAX_LABEL = 100;
export const MAX_TITLE = 200;
export const MAX_MESSAGE = 2000;
export const MAX_LIST = 20;

export type Plain = Record<string, unknown>;

export function isPlain(value: unknown): value is Plain {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function text(value: unknown, max: number): string | null {
	return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
}

export function optionalText(value: unknown, max: number): string | undefined | null {
	return value === undefined ? undefined : text(value, max);
}

export function optionalBoolean(value: unknown): boolean | undefined | null {
	return value === undefined || typeof value === 'boolean' ? value : null;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** Maps each item, or returns null when the list is too long or any item is refused. */
export function list<T>(value: unknown, item: (v: unknown) => T | null): T[] | null {
	if (!Array.isArray(value) || value.length > MAX_LIST) return null;
	const out: T[] = [];
	for (const v of value) {
		const parsed = item(v);
		if (parsed === null) return null;
		out.push(parsed);
	}
	return out;
}

export function optionalList<T>(value: unknown, item: (v: unknown) => T | null): T[] | undefined | null {
	return value === undefined ? undefined : list(value, item);
}

/** Drops keys whose value is undefined so rebuilt payloads carry only what was sent. */
export function compact<T extends Plain>(value: T): T {
	for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
	return value;
}
