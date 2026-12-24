// test/fixtures/bridge-v1-first-release holds the parsers as the first embedded-apps release shipped them,
// frozen: a dashboard or app built from that release keeps running them. These tests send today's messages through
// those copies (an older peer meets a newer one) and the older messages through today's parsers (a newer peer
// meets an older one). Never update the fixtures.
import { describe, expect, it } from 'vitest';
import { parseAppToHost as oldParseAppToHost } from '../fixtures/bridge-v1-first-release/host/parse-app-message';
import { parseHostToApp as oldParseHostToApp } from '../fixtures/bridge-v1-first-release/protocol/parse-host-message';
import { parseAppToHost, parseExtensionToHost } from '../../src/host/index';
import { BRIDGE_SOURCE, parseHostToApp } from '../../src/protocol/index';

const msg = (type: string, payload?: unknown, extra: Record<string, unknown> = {}) => ({ source: BRIDGE_SOURCE, v: 1, type, payload, ...extra });

const baseContext = { storeId: 's1', locale: 'en', timezone: 'Europe/London', currency: 'GBP', dashboardOrigin: 'https://app.opencals.test', theme: { primary: '1 2 3' } };
const extension = { target: 'appointment.details.block', handle: 'meeting-card', resourceId: '0b6f1c1e-7a52-4c38-9a8e-3c0c8b1b2f10' };

describe('an older app with a newer dashboard', () => {
	it('parses a context that carries an extension, and drops the extension', () => {
		const parsed = oldParseHostToApp(msg('context', { ...baseContext, colorScheme: 'dark', extension }));
		expect(parsed?.payload).toEqual({ ...baseContext, colorScheme: 'dark' });
		expect(parsed?.payload).not.toHaveProperty('extension');
	});

	it('drops extension-state', () => {
		expect(oldParseHostToApp(msg('extension-state', { clamped: true }))).toBeNull();
	});
});

describe('an older dashboard with a newer app', () => {
	it.each([
		['resize', { height: 120 }],
		['resize', { height: 120, hidden: true, summary: 'No meeting' }],
		['close', { refresh: true }],
		['close', {}],
		['open-app', { path: '/meetings' }],
		['open-app', {}],
	])('drops %s %j', (type, payload) => {
		expect(oldParseAppToHost(msg(type, payload))).toBeNull();
	});
});

describe('a newer dashboard with an older app', () => {
	const e1Messages = [
		msg('ready'),
		msg('session-token', undefined, { id: 'st-1' }),
		msg('navigate', { path: '/rules', replace: true }),
		msg('redirect', { to: 'opencals://admin/appointments/42' }),
		msg('open', { url: 'https://example.com/a', target: '_top' }),
		msg('toast', { message: 'Saved', kind: 'success' }),
		msg('loading', { on: true }),
		msg('title-bar', { title: 'Rules', primaryAction: { id: 'save', label: 'Save' } }),
		msg('title-bar'),
		msg('nav-menu', { items: [{ label: 'Rules', path: '/rules' }] }),
		msg('confirm', { title: 'Delete?', message: 'Sure?' }, { id: 'c1' }),
		msg('confirm-cancel', undefined, { id: 'c1' }),
	];

	it.each(e1Messages.map((m) => [m.type, m]))('parses %s on a full page exactly as before', (_type, message) => {
		expect(parseAppToHost(message)).toEqual(oldParseAppToHost(message));
		expect(parseAppToHost(message)).not.toBeNull();
	});

	it('parses the older contexts exactly as before', () => {
		for (const payload of [baseContext, { ...baseContext, colorScheme: 'light' }, { ...baseContext, colorScheme: 'blue' }]) {
			expect(parseHostToApp(msg('context', payload))).toEqual(oldParseHostToApp(msg('context', payload)));
		}
	});

	it('keeps the new message types off a full page', () => {
		for (const type of ['resize', 'close', 'open-app']) expect(parseAppToHost(msg(type, { height: 1 }))).toBeNull();
	});

	it('drops in an extension frame what a full page would send', () => {
		const fullPageOnly = e1Messages.filter((m) => !['ready', 'session-token', 'toast'].includes(m.type));
		for (const message of fullPageOnly) expect(parseExtensionToHost(message, 'action')).toBeNull();
	});
});
