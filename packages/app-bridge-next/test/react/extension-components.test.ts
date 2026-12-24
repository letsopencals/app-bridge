import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const hidden = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock('@opencals/app-bridge/react', async (importOriginal) => ({
	...(await importOriginal<object>()),
	useExtensionHidden: (...args: unknown[]) => void hidden.calls.push(args),
}));

const { ExtensionBlock, OpencalsExtensionLayout, OpencalsOpenInApp } = await import('../../src/react');
const { sendOpenApp } = await import('../../src/internal/extension-frame');

const DASHBOARD = 'https://app.opencals.test';

afterEach(() => {
	hidden.calls = [];
	vi.unstubAllGlobals();
});

describe('ExtensionBlock', () => {
	it('marks the element the dashboard measures, with padding and no background', () => {
		const html = renderToStaticMarkup(createElement(ExtensionBlock, { className: 'space-y-2' }, 'Note'));

		expect(html).toBe(
			'<div data-opencals-extension="" class="space-y-2" style="display:flow-root;padding:4px">Note</div>',
		);
		expect(html).not.toContain('background');
	});

	it('hands hidden and its summary to the head script, shown by default', () => {
		renderToStaticMarkup(createElement(ExtensionBlock, null, 'Note'));
		renderToStaticMarkup(createElement(ExtensionBlock, { hidden: true, summary: 'No note yet' }, null));

		expect(hidden.calls).toEqual([
			[false, undefined],
			[true, 'No note yet'],
		]);
	});
});

describe('OpencalsExtensionLayout', () => {
	it('wraps the route in one measured element that draws nothing', () => {
		expect(renderToStaticMarkup(createElement(OpencalsExtensionLayout, null, 'Page'))).toBe(
			'<div data-opencals-extension="" style="display:flow-root">Page</div>',
		);
	});
});

describe('OpencalsOpenInApp', () => {
	it('renders its message on the server, and the button only once it knows it is in an extension frame', () => {
		const html = renderToStaticMarkup(createElement(OpencalsOpenInApp, { label: 'Open Notes' }, 'Not here'));

		expect(html).toContain('<p style="margin:0">Not here</p>');
		expect(html).not.toContain('<button');
		expect(renderToStaticMarkup(createElement(OpencalsOpenInApp))).toContain(
			'This can&#x27;t be shown here right now.',
		);
	});
});

describe('sendOpenApp', () => {
	function stubFrame(framed: boolean) {
		const posted: [unknown, string][] = [];
		const parent = { postMessage: (message: unknown, origin: string) => posted.push([message, origin]) };
		const self: Record<string, unknown> = { __opencalsBridge: { dashboardOrigin: DASHBOARD } };
		self.parent = framed ? parent : self;
		vi.stubGlobal('window', self);
		return posted;
	}

	it('asks the dashboard window, at its origin, to open the app at a path or its home', () => {
		const posted = stubFrame(true);

		sendOpenApp('/notes');
		sendOpenApp();

		expect(posted).toEqual([
			[{ source: 'opencals-app-bridge', v: 1, type: 'open-app', payload: { path: '/notes' } }, DASHBOARD],
			[{ source: 'opencals-app-bridge', v: 1, type: 'open-app', payload: {} }, DASHBOARD],
		]);
	});

	it('sends nothing outside a frame', () => {
		const posted = stubFrame(false);

		sendOpenApp('/notes');

		expect(posted).toEqual([]);
	});
});
