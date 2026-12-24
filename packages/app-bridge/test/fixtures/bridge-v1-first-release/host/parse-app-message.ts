import {
	compact,
	isPlain,
	list,
	MAX_ID,
	MAX_LABEL,
	MAX_MESSAGE,
	MAX_PATH,
	MAX_TITLE,
	oneOf,
	optionalBoolean,
	optionalList,
	optionalText,
	text,
} from '../internal/fields';
import { parseEnvelope } from '../protocol/envelope';
import { parseNavigatePayload } from '../protocol/navigate';
import { normalisedPath } from '../protocol/path';
import type { AppToHostMessage, NavMenuItem, RedirectPayload, TitleBarAction, TitleBarBreadcrumb } from '../protocol/types';
import { dashboardPathFromRedirect, isAppsPath } from './dashboard-path';

const APP_TO_HOST_TYPES = new Set<string>(['ready', 'session-token', 'navigate', 'redirect', 'open', 'toast', 'loading', 'title-bar', 'nav-menu', 'confirm', 'confirm-cancel']);

/** Returns `url` when it is an absolute http(s) URL without credentials, whitespace or control characters. */
function httpUrl(url: unknown): string | null {
	if (typeof url !== 'string' || url.length > MAX_PATH || /[\s\\\u0000-\u001f\u007f]/.test(url)) return null;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
	if (parsed.username !== '' || parsed.password !== '') return null;
	return url;
}

function action(value: unknown): TitleBarAction | null {
	if (!isPlain(value)) return null;
	const id = text(value.id, MAX_ID);
	const label = text(value.label, MAX_LABEL);
	return id && label ? { id, label } : null;
}

/** A labelled path within the app; `refuseApps` also refuses paths under `/apps/`. */
function link(value: unknown, refuseApps: boolean): TitleBarBreadcrumb | NavMenuItem | null {
	if (!isPlain(value)) return null;
	const label = text(value.label, MAX_LABEL);
	const path = normalisedPath(value.path);
	if (!label || !path || (refuseApps && isAppsPath(path))) return null;
	return { label, path };
}

function appToHostPayload(type: string, p: unknown): unknown | null {
	switch (type) {
		case 'ready':
		case 'session-token':
		case 'confirm-cancel':
			return undefined;
		case 'navigate':
			return parseNavigatePayload(p);
		case 'redirect': {
			if (!isPlain(p) || dashboardPathFromRedirect(p.to) === null) return null;
			return { to: p.to as RedirectPayload['to'] };
		}
		case 'open': {
			if (!isPlain(p)) return null;
			const url = httpUrl(p.url);
			const target = oneOf(p.target, ['_top', '_blank'] as const);
			return url && target ? { url, target } : null;
		}
		case 'toast': {
			if (!isPlain(p)) return null;
			const message = text(p.message, MAX_MESSAGE);
			const kind = p.kind === undefined ? undefined : oneOf(p.kind, ['success', 'error', 'info'] as const);
			return message && kind !== null ? compact({ message, kind }) : null;
		}
		case 'loading':
			return isPlain(p) && typeof p.on === 'boolean' ? { on: p.on } : null;
		case 'title-bar': {
			if (p === undefined) return undefined;
			if (!isPlain(p)) return null;
			const title = text(p.title, MAX_TITLE);
			const breadcrumbs = optionalList(p.breadcrumbs, (v) => link(v, false));
			const primaryAction = p.primaryAction === undefined ? undefined : action(p.primaryAction);
			const secondaryActions = optionalList(p.secondaryActions, action);
			if (!title || breadcrumbs === null || primaryAction === null || secondaryActions === null) return null;
			return compact({ title, breadcrumbs, primaryAction, secondaryActions });
		}
		case 'nav-menu': {
			if (!isPlain(p)) return null;
			const items = list(p.items, (v) => link(v, true));
			return items ? { items } : null;
		}
		case 'confirm': {
			if (!isPlain(p)) return null;
			const title = text(p.title, MAX_TITLE);
			const message = text(p.message, MAX_MESSAGE);
			const confirmLabel = optionalText(p.confirmLabel, MAX_LABEL);
			const destructive = optionalBoolean(p.destructive);
			if (!title || !message || confirmLabel === null || destructive === null) return null;
			return compact({ title, message, confirmLabel, destructive });
		}
		default:
			return null;
	}
}

/**
 * Validates a message an app frame sent to the host. Returns a rebuilt message holding only declared fields, or
 * null for unknown types, malformed payloads, unsafe paths, non-http(s) `open` URLs, and `redirect`/`nav-menu`
 * targets that are not dashboard paths outside `/apps/`. The host must still check the event's source and origin.
 */
export function parseAppToHost(value: unknown): AppToHostMessage | null {
	return parseEnvelope(value, APP_TO_HOST_TYPES, appToHostPayload) as AppToHostMessage | null;
}
