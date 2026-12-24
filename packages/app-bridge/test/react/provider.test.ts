import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppBridgeProvider, useConfirm, useExtension, useExtensionHidden, useTitleBar, type ExtensionApi } from '../../src/react/index';
import { CONFIRM_TIMEOUT_MS } from '../../src/react/provider';
import type { ConfirmPayload, TitleBarPayload } from '../../src/protocol/index';

const DASHBOARD = 'https://app.opencals.test';

interface FakeFrame {
	posted: { type: string; id?: string; payload?: unknown }[];
	listeners: Set<(event: unknown) => void>;
	style: Map<string, string>;
	deliver(data: unknown): void;
}

let frame: FakeFrame;
let root: Root | null = null;

/**
 * A window framed by the dashboard, just enough for react-dom to mount components that render no elements: the
 * provider and hooks only talk to `window.parent` and write CSS variables on `<html>`.
 */
function installFrame(): FakeFrame {
	const posted: FakeFrame['posted'] = [];
	const listeners = new Set<(event: unknown) => void>();
	const style = new Map<string, string>();
	const parent = { postMessage: (message: FakeFrame['posted'][number]) => posted.push(message) };
	const fakeWindow = {
		parent,
		__opencalsBridge: { dashboardOrigin: DASHBOARD },
		addEventListener: (type: string, fn: (event: unknown) => void) => type === 'message' && listeners.add(fn),
		removeEventListener: (type: string, fn: (event: unknown) => void) => type === 'message' && listeners.delete(fn),
		HTMLIFrameElement: class {},
	};
	const documentElement = {
		style: {
			setProperty: (name: string, value: string) => void style.set(name, value),
			removeProperty: (name: string) => void style.delete(name),
		},
	};
	vi.stubGlobal('window', fakeWindow);
	vi.stubGlobal('document', { documentElement });
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
	const deliver = (data: unknown) => listeners.forEach((fn) => fn({ data, origin: DASHBOARD, source: parent }));
	return { posted, listeners, style, deliver };
}

function container(): Element {
	const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} };
	return { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} } as unknown as Element;
}

async function render(children: ReactNode): Promise<void> {
	root ??= createRoot(container());
	await act(async () => root!.render(createElement(AppBridgeProvider, null, children)));
}

async function unmountAll(): Promise<void> {
	if (!root) return;
	const r = root;
	root = null;
	await act(async () => r.unmount());
}

function message(type: string, payload: unknown, id?: string) {
	return { source: 'opencals-app-bridge', v: 1, type, id, payload };
}

function context(theme: Record<string, string>, colorScheme?: 'light' | 'dark') {
	const payload = { storeId: 's1', locale: 'en', timezone: 'UTC', currency: 'GBP', dashboardOrigin: DASHBOARD, theme };
	return message('context', colorScheme ? { ...payload, colorScheme } : payload);
}

beforeEach(() => {
	frame = installFrame();
});

afterEach(async () => {
	await unmountAll();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('useTitleBar', () => {
	function TitleBar({ bar }: { bar: TitleBarPayload | null }) {
		useTitleBar(bar);
		return null;
	}

	it('clears the title bar when the component unmounts', async () => {
		await render(createElement(TitleBar, { bar: { title: 'Rules' } }));
		expect(frame.posted.filter((m) => m.type === 'title-bar')).toEqual([expect.objectContaining({ payload: { title: 'Rules' } })]);
		await render(null);
		const titleBars = frame.posted.filter((m) => m.type === 'title-bar');
		expect(titleBars).toHaveLength(2);
		expect(titleBars[1].payload).toBeUndefined();
	});

	it('clears the title bar when the bar becomes null, and sends nothing for a bar that was never shown', async () => {
		await render(createElement(TitleBar, { bar: null }));
		expect(frame.posted.filter((m) => m.type === 'title-bar')).toHaveLength(0);
		await render(createElement(TitleBar, { bar: { title: 'Rules' } }));
		await render(createElement(TitleBar, { bar: null }));
		const titleBars = frame.posted.filter((m) => m.type === 'title-bar');
		expect(titleBars.map((m) => m.payload)).toEqual([{ title: 'Rules' }, undefined]);
	});
});

describe('useConfirm', () => {
	let ask: ((payload: ConfirmPayload) => Promise<boolean>) | null = null;

	function Asker() {
		ask = useConfirm();
		return null;
	}

	const confirmPayload = { title: 'Delete rule?', message: 'This cannot be undone.' };

	it('resolves with the dashboard answer', async () => {
		await render(createElement(Asker));
		const answer = ask!(confirmPayload);
		const request = frame.posted.find((m) => m.type === 'confirm')!;
		await act(async () => frame.deliver(message('confirm-result', { confirmed: true }, request.id)));
		await expect(answer).resolves.toBe(true);
		expect(frame.posted.filter((m) => m.type === 'confirm-cancel')).toEqual([]);
	});

	it('resolves false when the asking component unmounts, and ignores a late answer', async () => {
		vi.useFakeTimers();
		await render(createElement(Asker));
		const answer = ask!(confirmPayload);
		const request = frame.posted.find((m) => m.type === 'confirm')!;
		await render(null);
		await expect(answer).resolves.toBe(false);
		expect(vi.getTimerCount()).toBe(0);
		expect(frame.posted.filter((m) => m.type === 'confirm-cancel')).toMatchObject([{ id: request.id }]);
		frame.deliver(message('confirm-result', { confirmed: true }, request.id));
	});

	it('resolves false when the provider unmounts', async () => {
		vi.useFakeTimers();
		await render(createElement(Asker));
		const answer = ask!(confirmPayload);
		const request = frame.posted.find((m) => m.type === 'confirm')!;
		await unmountAll();
		await expect(answer).resolves.toBe(false);
		expect(frame.posted.filter((m) => m.type === 'confirm-cancel')).toMatchObject([{ id: request.id }]);
		expect(vi.getTimerCount()).toBe(0);
		expect(frame.listeners.size).toBe(0);
	});

	it('resolves false after five minutes without an answer', async () => {
		vi.useFakeTimers();
		await render(createElement(Asker));
		const answer = ask!(confirmPayload);
		let settled: boolean | undefined;
		void answer.then((value) => (settled = value));
		await act(async () => vi.advanceTimersByTime(CONFIRM_TIMEOUT_MS - 1));
		expect(settled).toBeUndefined();
		expect(frame.posted.some((m) => m.type === 'confirm-cancel')).toBe(false);
		await act(async () => vi.advanceTimersByTime(1));
		expect(settled).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
		const request = frame.posted.find((m) => m.type === 'confirm')!;
		expect(frame.posted.filter((m) => m.type === 'confirm-cancel')).toMatchObject([{ id: request.id }]);
	});
});

describe('host theme', () => {
	it('removes the variables of the previous theme when a new one arrives, and all of them on unmount', async () => {
		await render(null);
		await act(async () => frame.deliver(context({ primary: 'red', 'sidebar-accent': 'blue' })));
		expect(Object.fromEntries(frame.style)).toEqual({ '--primary': 'red', '--sidebar-accent': 'blue' });
		await act(async () => frame.deliver(context({ primary: 'green' })));
		expect(Object.fromEntries(frame.style)).toEqual({ '--primary': 'green' });
		await unmountAll();
		expect(frame.style.size).toBe(0);
	});

	it("follows the dashboard's colour scheme and clears it on unmount", async () => {
		await render(null);
		await act(async () => frame.deliver(context({ primary: 'red' }, 'dark')));
		expect(frame.style.get('color-scheme')).toBe('dark');
		await act(async () => frame.deliver(context({ primary: 'red' }, 'light')));
		expect(frame.style.get('color-scheme')).toBe('light');
		await act(async () => frame.deliver(context({ primary: 'red' })));
		expect(frame.style.has('color-scheme')).toBe(false);
		await act(async () => frame.deliver(context({ primary: 'red' }, 'dark')));
		await unmountAll();
		expect(frame.style.has('color-scheme')).toBe(false);
	});
});

describe('useExtension', () => {
	let api: ExtensionApi | null | undefined;

	function Reader() {
		api = useExtension();
		return null;
	}

	const extension = { target: 'appointment.details.action', handle: 'recreate', resourceId: '0b6f1c1e-7a52-4c38-9a8e-3c0c8b1b2f10' };

	beforeEach(() => {
		api = undefined;
	});

	it('is null on a full page and before the context arrives', async () => {
		await render(createElement(Reader));
		expect(api).toBeNull();
		await act(async () => frame.deliver(context({})));
		expect(api).toBeNull();
	});

	it('returns the extension from the context, and close and openApp post their messages', async () => {
		await render(createElement(Reader));
		await act(async () => frame.deliver(message('context', { ...(context({}).payload as object), extension })));
		expect(api).toMatchObject(extension);

		api!.close();
		api!.close({ refresh: true });
		api!.openApp();
		api!.openApp('/meetings/1');
		const sent = frame.posted.filter((m) => m.type === 'close' || m.type === 'open-app');
		expect(sent.map((m) => [m.type, m.payload])).toEqual([
			['close', {}],
			['close', { refresh: true }],
			['open-app', {}],
			['open-app', { path: '/meetings/1' }],
		]);
		expect(sent.every((m) => (m as { v?: number }).v === 1)).toBe(true);
	});
});

describe('useExtensionHidden', () => {
	function Hidden({ hidden, summary }: { hidden: boolean; summary?: string }) {
		useExtensionHidden(hidden, summary);
		return null;
	}

	it('tells the head script, and shows the block again on unmount', async () => {
		const setHidden = vi.fn();
		(window as unknown as { __opencalsBridge: object }).__opencalsBridge = { dashboardOrigin: DASHBOARD, extension: { setHidden } };
		await render(createElement(Hidden, { hidden: true, summary: 'No meeting' }));
		expect(setHidden).toHaveBeenLastCalledWith(true, 'No meeting');
		await render(null);
		expect(setHidden).toHaveBeenLastCalledWith(false);
	});

	it('does nothing on a full page', async () => {
		await expect(render(createElement(Hidden, { hidden: true }))).resolves.toBeUndefined();
	});
});
