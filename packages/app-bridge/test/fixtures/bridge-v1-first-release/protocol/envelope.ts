import { compact, MAX_ID, text, type Plain } from '../internal/fields';
import { BRIDGE_SOURCE, BRIDGE_VERSION } from './constants';
import type { BridgeMessage } from './types';

/** Requests the other side answers with the same `id`, and the replies that carry it back. */
const NEEDS_ID = new Set<string>(['session-token', 'confirm', 'confirm-cancel', 'confirm-result']);

/** True for any well-formed bridge envelope; payloads are validated by the receiver per type. */
export function isBridgeMessage(value: unknown): value is BridgeMessage {
	if (typeof value !== 'object' || value === null) return false;
	const m = value as Record<string, unknown>;
	return m.source === BRIDGE_SOURCE && m.v === BRIDGE_VERSION && typeof m.type === 'string';
}

/**
 * Validates the envelope and rebuilds the message from its declared fields: a known `type`, an `id` where the type
 * needs one, and the payload `payloadOf` accepts. Null when any of them is refused.
 *
 * @internal
 */
export function parseEnvelope(value: unknown, types: ReadonlySet<string>, payloadOf: (type: string, p: unknown) => unknown | null): BridgeMessage | null {
	if (!isBridgeMessage(value) || !types.has(value.type)) return null;
	const { type } = value;
	const id = value.id === undefined ? undefined : text(value.id, MAX_ID);
	if (id === null || (NEEDS_ID.has(type) && id === undefined)) return null;
	const payload = payloadOf(type, value.payload);
	if (payload === null) return null;
	return compact({ source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type, id, payload } as BridgeMessage & Plain);
}
