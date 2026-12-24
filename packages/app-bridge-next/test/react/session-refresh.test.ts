import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const DASHBOARD = 'https://app.opencals.test';
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const openInApp = vi.hoisted(() => ({ rendered: 0 }));

vi.mock('next/navigation.js', () => ({ useRouter: () => router }));
// The static state renders elements, which this element-free test window can't hold; count its renders instead.
vi.mock('../../src/react/opencals-open-in-app', () => ({
	OpencalsOpenInApp: () => {
		openInApp.rendered += 1;
		return null;
	},
}));

const { OpencalsSessionRefresh } = await import('../../src/react');

let root: Root | null = null;

/** A window framed by the dashboard, as a full page or (with the head script's extension bridge) an extension. */
function installFrame(extension: boolean): void {
	const bridge = extension
		? { dashboardOrigin: DASHBOARD, extension: { setHidden() {} } }
		: { dashboardOrigin: DASHBOARD };
	vi.stubGlobal('window', {
		parent: {},
		__opencalsBridge: bridge,
		addEventListener() {},
		removeEventListener() {},
		HTMLIFrameElement: class {},
	});
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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

async function render(): Promise<void> {
	root = createRoot(container());
	await act(async () => root!.render(createElement(OpencalsSessionRefresh, { children: null })));
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	router.refresh.mockReset();
	openInApp.rendered = 0;
	vi.unstubAllGlobals();
});

describe('OpencalsSessionRefresh', () => {
	it('asks for a fresh session once on a full page in the dashboard', async () => {
		installFrame(false);
		await render();

		expect(router.refresh).toHaveBeenCalledTimes(1);
		expect(openInApp.rendered).toBe(0);
	});

	it('never refreshes in an extension frame, and shows the static open-in-app state instead', async () => {
		installFrame(true);
		await render();
		await act(async () => root!.render(createElement(OpencalsSessionRefresh, { children: null })));

		expect(router.refresh).not.toHaveBeenCalled();
		expect(openInApp.rendered).toBeGreaterThan(0);
	});
});
