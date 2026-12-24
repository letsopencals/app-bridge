import type { ExtensionKind, ExtensionPage, ExtensionTarget } from './types';

/** Every place on a dashboard page an app can declare an extension for. */
export const EXTENSION_TARGETS: readonly ExtensionTarget[] = [
	'appointment.details.block',
	'order.details.block',
	'customer.details.block',
	'appointment.details.action',
	'order.details.action',
	'customer.details.action',
];

/** The pattern of an extension `handle`, the same one the backend checks declarations against. */
export const EXTENSION_HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** A block's `summary` (kept for compatibility, not shown) is cut to this many characters. */
export const EXTENSION_SUMMARY_MAX = 60;

/** True when `value` is one of `EXTENSION_TARGETS`. */
export function isExtensionTarget(value: unknown): value is ExtensionTarget {
	return typeof value === 'string' && (EXTENSION_TARGETS as readonly string[]).includes(value);
}

/** Whether the target is a block on the page or an action in its More actions menu. */
export function extensionKindOf(target: ExtensionTarget): ExtensionKind {
	return target.endsWith('.block') ? 'block' : 'action';
}

/** The page a target is on: the target without its kind, such as `appointment.details`. */
export function extensionPageOf(target: ExtensionTarget): ExtensionPage {
	return target.slice(0, target.lastIndexOf('.')) as ExtensionPage;
}
