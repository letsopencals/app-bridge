import { compact, isPlain, MAX_MESSAGE, oneOf, text } from '../internal/fields';
import { parseEnvelope } from '../protocol/envelope';
import { EXTENSION_SUMMARY_MAX } from '../protocol/extension';
import { normalisedPath } from '../protocol/path';
import type { ClosePayload, ExtensionKind, ExtensionToHostMessage, OpenAppPayload, OpenPayload, ResizePayload, ToastPayload } from '../protocol/types';
import { httpUrl } from './http-url';

/**
 * What a block may send. It lives inside a dashboard page, so nothing that changes the page around it (title bar,
 * sidebar, navigation, confirm dialogs, the loading bar) is accepted.
 */
const BLOCK_TYPES = new Set<string>(['ready', 'session-token', 'resize', 'toast', 'open', 'open-app']);

/** An action runs in a dialog it may also close. */
const ACTION_TYPES = new Set<string>([...BLOCK_TYPES, 'close']);

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

/**
 * Direction marks, overrides and isolates, and invisible separators. The dashboard
 * shows an app's text beside its own (the app's name before a toast, the block's heading), and these could make
 * that text read as reversed or run into the dashboard's words. Joiners stay: emoji and some scripts need them.
 */
const FORMAT_CHARACTERS = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/** The summary without control characters, cut to its maximum by code point; undefined when nothing is left. */
function summaryOf(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const cleaned = value.replace(CONTROL_CHARACTERS, '').replace(FORMAT_CHARACTERS, '').trim();
	const summary = Array.from(cleaned).slice(0, EXTENSION_SUMMARY_MAX).join('');
	return summary === '' ? undefined : summary;
}

/** Only the height can refuse a resize; the host clamps it, so a large value passes as sent. */
function resizePayload(payload: unknown): ResizePayload | null {
	if (!isPlain(payload)) return null;
	const { height } = payload;
	if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) return null;

	const hidden = payload.hidden === true ? true : undefined;
	return compact({ height, hidden, summary: summaryOf(payload.summary) });
}

function toastPayload(payload: unknown): ToastPayload | null {
	if (!isPlain(payload)) return null;
	const raw = text(payload.message, MAX_MESSAGE);
	const message = raw && text(raw.replace(FORMAT_CHARACTERS, ''), MAX_MESSAGE);
	const kind = payload.kind === undefined ? undefined : oneOf(payload.kind, ['success', 'error', 'info'] as const);
	return message && kind !== null ? compact({ message, kind }) : null;
}

/** An extension can't send the whole dashboard tab elsewhere: only a new tab is honoured. */
function openPayload(payload: unknown): OpenPayload | null {
	if (!isPlain(payload) || payload.target !== '_blank') return null;
	const url = httpUrl(payload.url);
	return url ? { url, target: '_blank' } : null;
}

/** No path opens the app's home; a path that isn't normalised refuses the message. */
function openAppPayload(payload: unknown): OpenAppPayload | null {
	if (payload === undefined) return {};
	if (!isPlain(payload)) return null;
	if (payload.path === undefined) return {};

	const path = normalisedPath(payload.path);
	return path === null ? null : { path };
}

/** Anything but a boolean `refresh` is left out, so a sloppy app still closes its dialog. */
function closePayload(payload: unknown): ClosePayload | null {
	if (payload === undefined) return {};
	if (!isPlain(payload)) return null;
	return typeof payload.refresh === 'boolean' ? { refresh: payload.refresh } : {};
}

const PAYLOAD_PARSERS: Record<string, (payload: unknown) => unknown | null> = {
	ready: () => undefined,
	'session-token': () => undefined,
	resize: resizePayload,
	toast: toastPayload,
	open: openPayload,
	'open-app': openAppPayload,
	close: closePayload,
};

function extensionToHostPayload(type: string, payload: unknown): unknown | null {
	const parser = PAYLOAD_PARSERS[type];
	return parser ? parser(payload) : null;
}

/**
 * Validates a message an extension frame sent to the host, by what its `kind` may send. Returns a rebuilt message
 * holding only declared fields, or null for a type that kind may not send, a malformed payload, a negative or
 * non-finite height, an `open` whose target is not `_blank`, or an `open-app` path that is not normalised. The
 * host must still check the event's source and origin.
 */
export function parseExtensionToHost(value: unknown, kind: ExtensionKind): ExtensionToHostMessage | null {
	const types = kind === 'action' ? ACTION_TYPES : BLOCK_TYPES;
	return parseEnvelope(value, types, extensionToHostPayload) as ExtensionToHostMessage | null;
}
