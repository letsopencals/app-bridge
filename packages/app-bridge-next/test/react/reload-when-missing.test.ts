import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionRefusal } from '../../src/app/types';

const reload = vi.hoisted(() => ({ calls: 0 }));

vi.mock('../../src/internal/extension-frame', () => ({
	reloadWithFreshToken: async () => {
		reload.calls += 1;
	},
}));

const { useReloadWhenMissing } = await import('../../src/internal/use-reload-when-missing');

let root: Root | null = null;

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

function Probe({ inExtension, reason }: { inExtension: boolean | null; reason?: ExtensionRefusal }) {
	useReloadWhenMissing(inExtension, reason);
	return null;
}

async function render(inExtension: boolean | null, reason?: ExtensionRefusal): Promise<void> {
	vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, HTMLIFrameElement: class {} });
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
	root ??= createRoot(container());
	await act(async () => root!.render(createElement(Probe, { inExtension, reason })));
}

afterEach(async () => {
	const mounted = root;
	root = null;
	await act(async () => mounted?.unmount());
	reload.calls = 0;
	vi.unstubAllGlobals();
});

describe('the open-in-app state’s reload', () => {
	it('asks for a token to reload with when the document came without one, in an extension frame', async () => {
		await render(true, 'missing');
		await render(true, 'missing');

		expect(reload.calls).toBe(1);
	});

	it('never asks for a refused token, nor without a reason', async () => {
		await render(true, 'refused');
		await render(true, undefined);

		expect(reload.calls).toBe(0);
	});

	it('never asks on a full page or while hydrating', async () => {
		await render(false, 'missing');
		await render(null, 'missing');

		expect(reload.calls).toBe(0);
	});
});
