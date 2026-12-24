import { describe, expect, it } from 'vitest';
import { BRIDGE_SOURCE, EXTENSION_TARGETS, extensionKindOf, extensionPageOf, isExtensionTarget, parseHostToApp } from '../../src/protocol/index';

const msg = (type: string, payload?: unknown, extra: Record<string, unknown> = {}) => ({ source: BRIDGE_SOURCE, v: 1, type, payload, ...extra });

const baseContext = { storeId: 's1', locale: 'en', timezone: 'UTC', currency: 'GBP', dashboardOrigin: 'https://app.opencals.test', theme: {} };
const extension = { target: 'order.details.action', handle: 'refund-note', resourceId: '0b6f1c1e-7a52-4c38-9a8e-3c0c8b1b2f10' };

describe('context.extension', () => {
	it('is parsed when the host sends it', () => {
		expect(parseHostToApp(msg('context', { ...baseContext, extension }))?.payload).toEqual({ ...baseContext, extension });
	});

	it('drops unknown fields inside it', () => {
		const parsed = parseHostToApp(msg('context', { ...baseContext, extension: { ...extension, path: '/x', appUrl: 'https://a' } }));
		expect(parsed?.payload).toEqual({ ...baseContext, extension });
	});

	it.each([
		['an unknown target', { ...extension, target: 'order.list.block' }],
		['a bad handle', { ...extension, handle: 'Bad Handle' }],
		['no resource id', { ...extension, resourceId: '' }],
		['a non-object', 'appointment'],
	])('leaves out an extension with %s and keeps the context', (_case, value) => {
		expect(parseHostToApp(msg('context', { ...baseContext, extension: value }))?.payload).toEqual(baseContext);
	});
});

describe('extension-state', () => {
	it('keeps a boolean clamped and refuses anything else', () => {
		expect(parseHostToApp(msg('extension-state', { clamped: true }))?.payload).toEqual({ clamped: true });
		expect(parseHostToApp(msg('extension-state', { clamped: false, extra: 1 }))?.payload).toEqual({ clamped: false });
		expect(parseHostToApp(msg('extension-state', { clamped: 'yes' }))).toBeNull();
		expect(parseHostToApp(msg('extension-state'))).toBeNull();
	});
});

describe('targets', () => {
	it('names the kind and page of each target', () => {
		expect(EXTENSION_TARGETS.map((t) => [extensionPageOf(t), extensionKindOf(t)])).toEqual([
			['appointment.details', 'block'],
			['order.details', 'block'],
			['customer.details', 'block'],
			['appointment.details', 'action'],
			['order.details', 'action'],
			['customer.details', 'action'],
		]);
		expect(isExtensionTarget('appointment.details.block')).toBe(true);
		expect(isExtensionTarget('appointment.details')).toBe(false);
	});
});
