import { describe, expect, it } from 'vitest';
import { dashboardPathFromRedirect, normalisedPath, parseAppToHost } from '../../src/host/index';
import { BRIDGE_SOURCE } from '../../src/protocol/index';

const msg = (type: string, payload?: unknown, extra: Record<string, unknown> = {}) => ({ source: BRIDGE_SOURCE, v: 1, type, payload, ...extra });

describe('normalisedPath', () => {
	it.each(['/', '/orders', '/orders/12', '/orders/', '/a?b=c', '/a#x', '/a?next=/b/../c', '/caf%C3%A9'])('accepts %s', (p) => expect(normalisedPath(p)).toBe(p));
	it.each([
		'',
		'orders',
		'//evil.example',
		'/a//b',
		'/a/../b',
		'/a/./b',
		'/..',
		'/a/%2e%2e/b',
		'/a/%2E/b',
		'/a/.%2e/b',
		'/a%2fb',
		'/a%2Fb',
		'/a%5cb',
		'/a\\b',
		'/a b',
		'/a\tb',
		'/a\nb',
		'/%zz',
		'https://evil.example/',
		`/${'a'.repeat(3000)}`,
		42,
	])('refuses %j', (p) => expect(normalisedPath(p)).toBeNull());
});


describe('dashboardPathFromRedirect', () => {
	it.each([
		['opencals://admin', '/'],
		['opencals://admin/', '/'],
		['opencals://admin/appointments/42', '/appointments/42'],
		['opencals://admin/orders?status=open', '/orders?status=open'],
		['opencals://admin/settings/apps', '/settings/apps'],
		['opencals://admin/apis-and-more', '/apis-and-more'],
		['opencals://admin/settings/api', '/settings/api'],
		['opencals://admin/organizations/o1/apps', '/organizations/o1/apps'],
		['opencals://admin/authors', '/authors'],
	])('maps %s to %s', (to, path) => expect(dashboardPathFromRedirect(to)).toBe(path));
	it.each([
		'opencals://admin/apps',
		'opencals://admin/apps/',
		'opencals://admin/apps/other-app',
		'opencals://admin/APPS/other-app',
		'opencals://admin/api/auth/signout-force',
		'opencals://admin/api',
		'opencals://admin/API/auth/signout-force',
		'opencals://admin/%61pi/auth/signout-force',
		'opencals://admin/%41PI/auth/signout-force',
		'opencals://admin/oauth/authorize?client_id=x',
		'opencals://admin/OAuth/install/some-app',
		'opencals://admin/%6Fauth/authorize',
		'opencals://admin/auth/shopify-link?token=x',
		'opencals://admin/Auth/verify-email',
		'opencals://admin/%61uth/sso',
		'opencals://admin/invite/abc',
		'opencals://admin/INVITE',
		'opencals://admin/organizations/invite/abc',
		'opencals://admin/organizations/%69nvite?token=x',
		'opencals://admin/%61pps/other-app',
		'opencals://admin///apps/x',
		'opencals://admin/x/../apps/y',
		'opencals://apps/x',
		'opencals://adminx/orders',
		'opencals://admin//evil.example',
		'https://evil.example',
		'/orders',
		'javascript:alert(1)',
	])('refuses %s', (to) => expect(dashboardPathFromRedirect(to)).toBeNull());
});


describe('parseAppToHost', () => {
	it('rebuilds a message with only its declared fields', () => {
		const parsed = parseAppToHost({ ...msg('toast', { message: 'Saved', kind: 'success', html: '<b>' }), extra: 1 });
		expect(parsed).toEqual({ source: BRIDGE_SOURCE, v: 1, type: 'toast', payload: { message: 'Saved', kind: 'success' } });
	});

	it.each(['context', 'confirm-result', 'title-bar-action', '__proto__', 'constructor', 'toString', 'unknown'])('refuses the type %s', (type) =>
		expect(parseAppToHost(msg(type, {}))).toBeNull(),
	);

	it('accepts ready without a payload', () => {
		expect(parseAppToHost(msg('ready'))).toEqual({ source: BRIDGE_SOURCE, v: 1, type: 'ready' });
	});

	it('needs an id on requests that get a reply', () => {
		expect(parseAppToHost(msg('session-token'))).toBeNull();
		expect(parseAppToHost(msg('session-token', undefined, { id: 'a1' }))).toMatchObject({ type: 'session-token', id: 'a1' });
		expect(parseAppToHost(msg('confirm', { title: 'Delete?', message: 'Sure?' }))).toBeNull();
		expect(parseAppToHost(msg('confirm', { title: 'Delete?', message: 'Sure?', destructive: true }, { id: 'c1' }))).toMatchObject({ id: 'c1' });
		expect(parseAppToHost(msg('session-token', undefined, { id: 7 }))).toBeNull();
		expect(parseAppToHost(msg('confirm-cancel'))).toBeNull();
		expect(parseAppToHost(msg('confirm-cancel', { storeId: 'other' }, { id: 'c1' }))).toEqual({ source: 'opencals-app-bridge', v: 1, type: 'confirm-cancel', id: 'c1' });
		expect(parseAppToHost(msg('session-token', undefined, { id: 'x'.repeat(200) }))).toBeNull();
	});

	it('accepts navigate only to normalised paths', () => {
		expect(parseAppToHost(msg('navigate', { path: '/bookings/3', replace: true }))?.payload).toEqual({ path: '/bookings/3', replace: true });
		for (const path of ['bookings', '//evil.example', '/a/../b', '/a/%2e%2e/b', '/a%2fb', 'https://evil.example/'])
			expect(parseAppToHost(msg('navigate', { path }))).toBeNull();
		expect(parseAppToHost(msg('navigate', { path: '/a', replace: 'yes' }))).toBeNull();
	});

	it('accepts open only for http(s) URLs', () => {
		expect(parseAppToHost(msg('open', { url: 'https://example.com/a', target: '_blank' }))).not.toBeNull();
		expect(parseAppToHost(msg('open', { url: 'http://example.com', target: '_top' }))).not.toBeNull();
		for (const url of ['javascript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'opencals://admin/orders', '/relative', 'https://user:pw@example.com'])
			expect(parseAppToHost(msg('open', { url, target: '_blank' }))).toBeNull();
		expect(parseAppToHost(msg('open', { url: 'https://example.com', target: '_self' }))).toBeNull();
	});

	it('accepts redirect only to dashboard paths outside /apps/', () => {
		expect(parseAppToHost(msg('redirect', { to: 'opencals://admin/appointments/1' }))).not.toBeNull();
		expect(parseAppToHost(msg('redirect', { to: 'opencals://admin/apps/other' }))).toBeNull();
		expect(parseAppToHost(msg('redirect', { to: 'https://evil.example' }))).toBeNull();
	});

	it('refuses nav-menu items under /apps/ and unsafe paths', () => {
		expect(parseAppToHost(msg('nav-menu', { items: [{ label: 'Rules', path: '/rules' }] }))).not.toBeNull();
		expect(parseAppToHost(msg('nav-menu', { items: [{ label: 'Other', path: '/apps/other' }] }))).toBeNull();
		expect(parseAppToHost(msg('nav-menu', { items: [{ label: 'Up', path: '/a/../b' }] }))).toBeNull();
		expect(parseAppToHost(msg('nav-menu', { items: Array.from({ length: 21 }, (_, i) => ({ label: `L${i}`, path: '/x' })) }))).toBeNull();
	});

	it('checks title-bar breadcrumbs and actions', () => {
		const ok = { title: 'Rules', breadcrumbs: [{ label: 'Home', path: '/' }], primaryAction: { id: 'save', label: 'Save' }, secondaryActions: [{ id: 'x', label: 'X' }] };
		expect(parseAppToHost(msg('title-bar', ok))?.payload).toEqual(ok);
		expect(parseAppToHost(msg('title-bar', { ...ok, breadcrumbs: [{ label: 'Bad', path: '//evil' }] }))).toBeNull();
		expect(parseAppToHost(msg('title-bar', { ...ok, primaryAction: { id: '', label: 'Save' } }))).toBeNull();
		expect(parseAppToHost(msg('title-bar', { title: '' }))).toBeNull();
		expect(parseAppToHost(msg('title-bar', null))).toBeNull();
	});

	it('accepts a title-bar without a payload, which clears the bar', () => {
		const cleared = parseAppToHost(msg('title-bar', undefined));
		expect(cleared).toEqual({ source: 'opencals-app-bridge', v: 1, type: 'title-bar' });
	});

	it('checks toast and loading payloads', () => {
		expect(parseAppToHost(msg('toast', { message: 'x', kind: 'warning' }))).toBeNull();
		expect(parseAppToHost(msg('toast', { message: '' }))).toBeNull();
		expect(parseAppToHost(msg('loading', { on: true }))?.payload).toEqual({ on: true });
		expect(parseAppToHost(msg('loading', { on: 1 }))).toBeNull();
	});
});
