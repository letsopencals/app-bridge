import { isPlain, MAX_ID, oneOf, text } from '../internal/fields';
import { parseEnvelope } from './envelope';
import { parseNavigatePayload } from './navigate';
import { EXTENSION_HANDLE, isExtensionTarget } from './extension';
import type { HostContext, HostExtension, HostToAppMessage } from './types';

const HOST_TO_APP_TYPES = new Set<string>(['context', 'session-token', 'navigate', 'title-bar-action', 'confirm-result', 'extension-state']);
const CONTEXT_FIELDS = ['storeId', 'locale', 'timezone', 'currency', 'dashboardOrigin'] as const;

/** The context's extension, or null when it is absent or malformed. */
function contextExtension(value: unknown): HostExtension | null {
	if (!isPlain(value) || !isExtensionTarget(value.target)) return null;
	const handle = typeof value.handle === 'string' && EXTENSION_HANDLE.test(value.handle) ? value.handle : null;
	const resourceId = text(value.resourceId, MAX_ID);
	return handle && resourceId ? { target: value.target, handle, resourceId } : null;
}

function contextPayload(p: unknown): HostContext | null {
	if (!isPlain(p) || !isPlain(p.theme)) return null;
	if (CONTEXT_FIELDS.some((f) => typeof p[f] !== 'string')) return null;
	const theme: Record<string, string> = {};
	for (const [key, value] of Object.entries(p.theme)) if (typeof value === 'string') theme[key] = value;
	const context: HostContext = {
		storeId: p.storeId as string,
		locale: p.locale as string,
		timezone: p.timezone as string,
		currency: p.currency as string,
		theme,
		dashboardOrigin: p.dashboardOrigin as string,
	};
	// Any other value of these optional fields is left out rather than refusing the whole context.
	const colorScheme = oneOf(p.colorScheme, ['light', 'dark'] as const);
	if (colorScheme) context.colorScheme = colorScheme;
	const extension = contextExtension(p.extension);
	if (extension) context.extension = extension;
	return context;
}

function hostToAppPayload(type: string, p: unknown): unknown | null {
	switch (type) {
		case 'context':
			return contextPayload(p);
		case 'session-token':
			return isPlain(p) && typeof p.token === 'string' && typeof p.expiresAt === 'string' ? { token: p.token, expiresAt: p.expiresAt } : null;
		case 'navigate':
			return parseNavigatePayload(p);
		case 'title-bar-action': {
			const id = isPlain(p) ? text(p.id, MAX_ID) : null;
			return id ? { id } : null;
		}
		case 'confirm-result':
			return isPlain(p) && typeof p.confirmed === 'boolean' ? { confirmed: p.confirmed } : null;
		case 'extension-state':
			return isPlain(p) && typeof p.clamped === 'boolean' ? { clamped: p.clamped } : null;
		default:
			return null;
	}
}

/**
 * Validates a message the host sent to an app frame. Returns a rebuilt message holding only declared fields, or
 * null when it is malformed. The app must still check the event's source and origin.
 */
export function parseHostToApp(value: unknown): HostToAppMessage | null {
	return parseEnvelope(value, HOST_TO_APP_TYPES, hostToAppPayload) as HostToAppMessage | null;
}
