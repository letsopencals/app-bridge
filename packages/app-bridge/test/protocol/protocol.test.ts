import { describe, expect, it } from 'vitest';
import { BRIDGE_SOURCE, isBridgeMessage, parseHostToApp } from '../../src/protocol/index';

const msg = (type: string, payload?: unknown, extra: Record<string, unknown> = {}) => ({ source: BRIDGE_SOURCE, v: 1, type, payload, ...extra });

describe('isBridgeMessage', () => {
	it('accepts a well-formed envelope', () => {
		expect(isBridgeMessage(msg('ready'))).toBe(true);
	});
	it.each([null, 'x', 1, [], { source: 'other', v: 1, type: 'ready' }, { source: BRIDGE_SOURCE, v: 2, type: 'ready' }, { source: BRIDGE_SOURCE, v: 1 }])(
		'refuses %j',
		(value) => expect(isBridgeMessage(value)).toBe(false),
	);
});


describe('parseHostToApp', () => {
	it('accepts a context and keeps only string theme values', () => {
		const payload = { storeId: 's', locale: 'en', timezone: 'Europe/London', currency: 'GBP', dashboardOrigin: 'https://app.opencals.com', theme: { primary: '1 2 3', bad: 4 } };
		expect(parseHostToApp(msg('context', payload))?.payload).toEqual({ ...payload, theme: { primary: '1 2 3' } });
	});
	it('accepts the dashboard colour scheme in a context, and leaves out any other value', () => {
		const payload = { storeId: 's', locale: 'en', timezone: 'UTC', currency: 'GBP', dashboardOrigin: 'https://app.opencals.com', theme: {} };
		expect(parseHostToApp(msg('context', { ...payload, colorScheme: 'dark' }))?.payload).toEqual({ ...payload, colorScheme: 'dark' });
		expect(parseHostToApp(msg('context', { ...payload, colorScheme: 'light' }))?.payload).toEqual({ ...payload, colorScheme: 'light' });
		expect(parseHostToApp(msg('context', { ...payload, colorScheme: 'normal' }))?.payload).toEqual(payload);
		expect(parseHostToApp(msg('context', payload))?.payload).toEqual(payload);
	});
	it('refuses app-only types and malformed payloads', () => {
		expect(parseHostToApp(msg('toast', { message: 'x' }))).toBeNull();
		expect(parseHostToApp(msg('confirm-result', { confirmed: 'yes' }, { id: 'c' }))).toBeNull();
		expect(parseHostToApp(msg('confirm-result', { confirmed: true }))).toBeNull();
		expect(parseHostToApp(msg('confirm-result', { confirmed: true }, { id: 'c' }))).not.toBeNull();
		expect(parseHostToApp(msg('session-token', { token: 1 }, { id: 'a' }))).toBeNull();
		expect(parseHostToApp(msg('session-token', { token: 't', expiresAt: 'x' }))).toBeNull();
	});
});
