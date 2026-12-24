import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DASHBOARD = 'https://app.opencals.test';
const navigation = vi.hoisted(() => ({ pathname: '/', replace: vi.fn(), push: vi.fn() }));

vi.mock('next/navigation.js', () => ({
	usePathname: () => navigation.pathname,
	useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
}));

const { OpencalsProvider } = await import('../../src/react');
type OpencalsProviderProps = import('../../src/react').OpencalsProviderProps;

interface FakeFrame {
	posted: { type: string; payload?: unknown }[];
	classes: Set<string>;
	deliver(data: unknown): void;
}

let frame: FakeFrame;
let root: Root | null = null;

/**
 * A window framed by the dashboard, just enough for react-dom to mount components that render no elements: the
 * provider only talks to `window.parent` and writes on `<html>`.
 */
function installFrame(search = '', extension = false): FakeFrame {
	const posted: FakeFrame['posted'] = [];
	const listeners = new Set<(event: unknown) => void>();
	const classes = new Set<string>();
	const parent = { postMessage: (message: FakeFrame['posted'][number]) => posted.push(message) };
	vi.stubGlobal('window', {
		parent,
		location: { search },
		__opencalsBridge: extension
			? { dashboardOrigin: DASHBOARD, extension: { setHidden() {} } }
			: { dashboardOrigin: DASHBOARD },
		addEventListener: (type: string, fn: (event: unknown) => void) => type === 'message' && listeners.add(fn),
		removeEventListener: (type: string, fn: (event: unknown) => void) => type === 'message' && listeners.delete(fn),
		HTMLIFrameElement: class {},
	});
	vi.stubGlobal('document', {
		documentElement: {
			style: { setProperty: () => undefined, removeProperty: () => undefined },
			classList: {
				toggle: (name: string, force: boolean) => void (force ? classes.add(name) : classes.delete(name)),
				remove: (name: string) => void classes.delete(name),
			},
		},
	});
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
	const deliver = (data: unknown) => listeners.forEach((fn) => fn({ data, origin: DASHBOARD, source: parent }));

	return { posted, classes, deliver };
}

function container(): Element {
	const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} };
	return {
		nodeType: 1,
		nodeName: 'DIV',
		tagName: 'DIV',
		namespaceURI: 'http://www.w3.org/1999/xhtml',
		ownerDocument: doc,
		addEventListener() {},
		removeEventListener() {},
	} as unknown as Element;
}

async function render(props: Omit<OpencalsProviderProps, 'children'> = {}): Promise<void> {
	root ??= createRoot(container());
	await act(async () => root!.render(createElement(OpencalsProvider, { ...props, children: null })));
}

function message(type: string, payload: unknown) {
	return { source: 'opencals-app-bridge', v: 1, type, payload };
}

function context(colorScheme: 'light' | 'dark') {
	return message('context', {
		storeId: 's1',
		locale: 'en',
		timezone: 'UTC',
		currency: 'GBP',
		dashboardOrigin: DASHBOARD,
		theme: {},
		colorScheme,
	});
}

const sent = (type: string) => frame.posted.filter((posted) => posted.type === type).map((posted) => posted.payload);

beforeEach(() => {
	navigation.pathname = '/';
	navigation.replace.mockReset();
	navigation.push.mockReset();
	frame = installFrame();
});

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	vi.unstubAllGlobals();
});

describe('OpencalsProvider', () => {
	it('reports each route change of the app to the dashboard as a replace', async () => {
		await render();
		navigation.pathname = '/rules';
		await render();

		expect(sent('navigate')).toEqual([
			{ path: '/', replace: true },
			{ path: '/rules', replace: true },
		]);
	});

	it('moves the app when the dashboard asks, and reports the move once, which the dashboard ignores', async () => {
		await render();
		await act(async () => frame.deliver(message('navigate', { path: '/rules', replace: true })));

		expect(navigation.replace).toHaveBeenCalledWith('/rules');
		navigation.pathname = '/rules';
		await render();
		await render();

		expect(sent('navigate')).toEqual([
			{ path: '/', replace: true },
			{ path: '/rules', replace: true },
		]);
	});

	it('keeps the query string in the path it reports', async () => {
		frame = installFrame('?tab=2');
		navigation.pathname = '/settings';
		await render();

		expect(sent('navigate')).toEqual([{ path: '/settings?tab=2', replace: true }]);
	});

	it('sets the app’s sidebar links when given, and sends none without them', async () => {
		await render();
		expect(sent('nav-menu')).toEqual([]);

		await render({ navMenu: [{ label: 'Rules', path: '/rules' }] });
		expect(sent('nav-menu')).toEqual([{ items: [{ label: 'Rules', path: '/rules' }] }]);
	});

	it('follows the dashboard’s colour scheme with the dark class on <html>, unless turned off', async () => {
		await render();
		await act(async () => frame.deliver(context('dark')));
		expect(frame.classes.has('dark')).toBe(true);

		await act(async () => frame.deliver(context('light')));
		expect(frame.classes.has('dark')).toBe(false);

		await render({ darkClass: false });
		await act(async () => frame.deliver(context('dark')));
		expect(frame.classes.has('dark')).toBe(false);
	});

	it('sends no route changes and no sidebar links in an extension frame, and still follows the colour scheme', async () => {
		frame = installFrame('?ext=1', true);
		await render({ navMenu: [{ label: 'Rules', path: '/rules' }] });
		navigation.pathname = '/extensions/note';
		await render({ navMenu: [{ label: 'Rules', path: '/rules' }] });
		await act(async () => frame.deliver(context('dark')));

		expect(sent('navigate')).toEqual([]);
		expect(sent('nav-menu')).toEqual([]);
		expect(sent('ready')).toHaveLength(1);
		expect(frame.classes.has('dark')).toBe(true);
	});
});
