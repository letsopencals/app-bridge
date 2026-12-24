import { describe, expect, it } from 'vitest';
import { openAppPath, parseExtensionToHost } from '../../src/host/index';
import { BRIDGE_SOURCE, BRIDGE_VERSION, isBridgeMessage } from '../../src/protocol/index';

const msg = (type: string, payload?: unknown, extra: Record<string, unknown> = {}) => ({ source: BRIDGE_SOURCE, v: 1, type, payload, ...extra });
const payloadOf = (type: string, payload: unknown, kind: 'block' | 'action' = 'action') => parseExtensionToHost(msg(type, payload), kind)?.payload;

describe('parseExtensionToHost: resize', () => {
	it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, '120', null])('drops the height %j', (height) => {
		expect(parseExtensionToHost(msg('resize', { height }), 'block')).toBeNull();
	});

	it('keeps large heights for the host to clamp, and zero', () => {
		expect(payloadOf('resize', { height: 1e9 })).toEqual({ height: 1e9 });
		expect(payloadOf('resize', { height: 120 })).toEqual({ height: 120 });
		expect(payloadOf('resize', { height: 0 })).toEqual({ height: 0 });
	});

	it('cuts the summary to 60 characters and keeps hidden only when true', () => {
		const long = 'x'.repeat(61);
		expect(payloadOf('resize', { height: 48, hidden: true, summary: long })).toEqual({ height: 48, hidden: true, summary: 'x'.repeat(60) });
		expect(payloadOf('resize', { height: 48, hidden: false })).toEqual({ height: 48 });
		expect(payloadOf('resize', { height: 48, hidden: 'yes', summary: 7 })).toEqual({ height: 48 });
	});

	it('cuts the summary by character, not UTF-16 unit, and strips control characters', () => {
		const emoji = '\u{1F600}'.repeat(61);
		expect(payloadOf('resize', { height: 1, hidden: true, summary: emoji })).toEqual({ height: 1, hidden: true, summary: '\u{1F600}'.repeat(60) });
		expect(payloadOf('resize', { height: 1, hidden: true, summary: 'No\nmeeting\u0000' })).toEqual({ height: 1, hidden: true, summary: 'Nomeeting' });
		expect(payloadOf('resize', { height: 1, hidden: true, summary: '  ' })).toEqual({ height: 1, hidden: true });
	});

	it('strips direction overrides and invisible separators from the summary and toasts, keeping joiners', () => {
		expect(payloadOf('resize', { height: 1, hidden: true, summary: '\u202eyaid\u2066x\u2069\u200b' })).toEqual({ height: 1, hidden: true, summary: 'yaidx' });
		expect(payloadOf('resize', { height: 1, hidden: true, summary: '\u{1F468}\u200d\u{1F469}' })).toEqual({ height: 1, hidden: true, summary: '\u{1F468}\u200d\u{1F469}' });
		expect(payloadOf('toast', { message: '\u202eSaved' })).toEqual({ message: 'Saved' });
		expect(payloadOf('toast', { message: '\u202e' })).toBeUndefined();
	});

	it('drops fields it does not know', () => {
		expect(payloadOf('resize', { height: 10, width: 500, html: '<b>' })).toEqual({ height: 10 });
	});
});

describe('parseExtensionToHost: close', () => {
	it('keeps only a boolean refresh', () => {
		expect(payloadOf('close', { refresh: 'yes' })).toEqual({});
		expect(payloadOf('close', { refresh: true })).toEqual({ refresh: true });
		expect(payloadOf('close', { refresh: false })).toEqual({ refresh: false });
		expect(payloadOf('close', {})).toEqual({});
		expect(parseExtensionToHost(msg('close'), 'action')).not.toBeNull();
	});

	it('refuses a payload that is not an object', () => {
		expect(parseExtensionToHost(msg('close', 'refresh'), 'action')).toBeNull();
	});
});

describe('parseExtensionToHost: what each kind may send', () => {
	const shared = [
		msg('ready'),
		msg('session-token', undefined, { id: 'st-1' }),
		msg('resize', { height: 1 }),
		msg('toast', { message: 'Saved' }),
		msg('open', { url: 'https://zoom.example/j/1', target: '_blank' }),
		msg('open-app', { path: '/meetings' }),
	];
	const dropped = [
		msg('title-bar', { title: 'x' }),
		msg('nav-menu', { items: [] }),
		msg('navigate', { path: '/x' }),
		msg('redirect', { to: 'opencals://admin/orders' }),
		msg('confirm', { title: 'x', message: 'y' }, { id: 'c' }),
		msg('confirm-cancel', undefined, { id: 'c' }),
		msg('loading', { on: true }),
	];

	it.each(shared.map((m) => [m.type, m]))('accepts %s from a block and an action', (_type, message) => {
		expect(parseExtensionToHost(message, 'block')).not.toBeNull();
		expect(parseExtensionToHost(message, 'action')).not.toBeNull();
	});

	it('accepts close only from an action', () => {
		expect(parseExtensionToHost(msg('close', {}), 'block')).toBeNull();
		expect(parseExtensionToHost(msg('close', {}), 'action')).not.toBeNull();
	});

	it.each(dropped.map((m) => [m.type, m]))('drops %s from both kinds', (_type, message) => {
		expect(parseExtensionToHost(message, 'block')).toBeNull();
		expect(parseExtensionToHost(message, 'action')).toBeNull();
	});

	it('honours open only with _blank', () => {
		expect(parseExtensionToHost(msg('open', { url: 'https://zoom.example/j/1', target: '_top' }), 'block')).toBeNull();
		expect(parseExtensionToHost(msg('open', { url: 'javascript:alert(1)', target: '_blank' }), 'block')).toBeNull();
	});

	it('still needs an id on session-token', () => {
		expect(parseExtensionToHost(msg('session-token'), 'block')).toBeNull();
	});
});

describe('open-app paths', () => {
	it.each(['/../../settings', '//evil', 'https://x', '/a/%2e%2e/b', 'meetings', '/a\\b'])('drops the message for %j', (path) => {
		expect(parseExtensionToHost(msg('open-app', { path }), 'block')).toBeNull();
		expect(openAppPath('zoom', path)).toBeNull();
	});

	it('opens the app home without a path', () => {
		expect(payloadOf('open-app', {})).toEqual({});
		expect(parseExtensionToHost(msg('open-app'), 'block')?.payload).toEqual({});
		expect(openAppPath('zoom')).toBe('/apps/zoom');
	});

	it.each([
		['/', '/apps/zoom'],
		['/?tab=a', '/apps/zoom?tab=a'],
		['/#top', '/apps/zoom#top'],
		['/meetings/42', '/apps/zoom/meetings/42'],
		['/meetings/42?tab=notes', '/apps/zoom/meetings/42?tab=notes'],
	])('joins %s under /apps/<handle>', (path, expected) => {
		expect(openAppPath('zoom', path)).toBe(expected);
	});

	it('never leaves /apps/<handle>', () => {
		for (const path of ['/', '/a', '/a/b?c=../d', '/x#..']) expect(openAppPath('zoom', path)).toMatch(/^\/apps\/zoom(?:[/?#]|$)/);
	});

	it('encodes the handle as one segment and refuses empty or dot handles', () => {
		expect(openAppPath('a/b', '/x')).toBe('/apps/a%2Fb/x');
		for (const handle of ['', '.', '..']) expect(openAppPath(handle, '/x')).toBeNull();
	});
});

describe('extension messages keep the envelope', () => {
	it('carry v:1 and are refused under any other version', () => {
		const parsed = parseExtensionToHost(msg('resize', { height: 5 }), 'block');
		expect(parsed).toEqual({ source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'resize', payload: { height: 5 } });
		expect(BRIDGE_VERSION).toBe(1);
		expect(parseExtensionToHost({ ...msg('resize', { height: 5 }), v: 2 }, 'block')).toBeNull();
		expect(isBridgeMessage({ ...msg('resize', { height: 5 }), v: 2 })).toBe(false);
	});
});
