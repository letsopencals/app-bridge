import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { bridgeHeadScript } from '../../src/script/index';

const DASHBOARD = 'https://app.opencals.test';
const APP = 'https://zoom.apps.test';
const EXT = `${APP}/extensions/meeting?id_token=t&store=s1&ext=1`;

/** An element whose height the test sets; it reports that height through getBoundingClientRect. */
class FakeElement {
	height = 0;
	/** Distance from the top of the viewport. */
	top = 0;
	textContent = '';
	children: FakeElement[] = [];

	getBoundingClientRect() {
		return { height: this.height, top: this.top, bottom: this.top + this.height };
	}

	appendChild(child: FakeElement) {
		this.children.push(child);
		return child;
	}
}

interface FrameOptions {
	/** The head script runs before the body exists, as it does in a real `<head>`. */
	loading?: boolean;
	framed?: boolean;
	bodyMargin?: string;
	/** The frame window's name, which survives navigations within the frame. */
	name?: string;
}

/** A document with a body, a head that collects injected styles, and an optional marked content element. */
function fakeDocument(opts: FrameOptions) {
	const body = new FakeElement();
	const head = new FakeElement();
	const domListeners: (() => void)[] = [];
	const state = {
		marker: null as FakeElement | null,
		/** An open `showModal()` dialog, as `dialog:modal` finds it. */
		modal: null as unknown,
		activeElement: null as unknown,
	};

	const document = {
		readyState: opts.loading ? 'loading' : 'complete',
		head,
		documentElement: new FakeElement(),
		body: opts.loading ? null : body,
		createElement: () => new FakeElement(),
		querySelector: (selector: string) =>
			selector === '[data-opencals-extension]' ? state.marker : selector === 'dialog:modal' ? state.modal : null,
		get activeElement() {
			return state.activeElement;
		},
		addEventListener: (type: string, fn: () => void) => type === 'DOMContentLoaded' && domListeners.push(fn),
	};

	const mutationCallbacks: (() => void)[] = [];
	class MutationObserver {
		constructor(private readonly callback: () => void) {}
		observe() {
			mutationCallbacks.push(this.callback);
		}
		disconnect() {
			mutationCallbacks.splice(mutationCallbacks.indexOf(this.callback) >>> 0, 1);
		}
	}

	/** The parser adds the body; `DOMContentLoaded` may come much later on a streamed page. */
	const bodyArrives = () => {
		document.body = body;
		[...mutationCallbacks].forEach((fn) => fn());
	};
	const loaded = () => {
		document.readyState = 'interactive';
		document.body = body;
		domListeners.forEach((fn) => fn());
	};
	return { document, body, head, state, loaded, bodyArrives, MutationObserver };
}

/** A ResizeObserver class that records what it observes; `fireAll` runs every observer's callback. */
function fakeResizeObserver() {
	const callbacks: (() => void)[] = [];
	const observed = new Set<unknown>();

	class ResizeObserver {
		constructor(callback: () => void) {
			callbacks.push(callback);
		}
		observe(target: unknown) {
			observed.add(target);
		}
		unobserve(target: unknown) {
			observed.delete(target);
		}
	}

	return { ResizeObserver, observed, fireAll: () => callbacks.forEach((fn) => fn()) };
}

/** The browser globals the head script reads; animation frames queue in `frames` until the test flushes them. */
function browserGlobals(href: string, dom: ReturnType<typeof fakeDocument>, opts: FrameOptions) {
	const frames: (() => void)[] = [];
	const addresses: string[] = [];
	const resize = fakeResizeObserver();
	const margin = opts.bodyMargin ?? '0px';

	const globals: Record<string, any> = {
		location: { href, origin: new URL(href).origin },
		name: opts.name ?? '',
		scrollY: 0,
		history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => addresses.push(url) },
		fetch: () => Promise.resolve(new Response(null)),
		document: dom.document,
		ResizeObserver: resize.ResizeObserver,
		MutationObserver: dom.MutationObserver,
		getComputedStyle: () => ({ marginTop: margin, marginBottom: margin }),
		// The fallback timer never fires within a test, so only flushed frames report.
		requestAnimationFrame: (fn: () => void) => frames.push(fn),
		cancelAnimationFrame: () => undefined,
		setTimeout: () => 0,
		clearTimeout: () => undefined,
		URL,
		Headers,
		Request,
		Response,
		ReadableStream,
		atob,
	};
	return { globals, frames, addresses, resize };
}

/** Runs the head script in a fake framed window whose layout the test drives. */
function extensionFrame(href: string, opts: FrameOptions = {}) {
	const posted: { message: any; targetOrigin: string }[] = [];
	const parent = { postMessage: (message: any, targetOrigin: string) => posted.push({ message, targetOrigin }) };
	const messageListeners: ((event: unknown) => void)[] = [];
	const keyListeners: ((event: unknown) => void)[] = [];

	const dom = fakeDocument(opts);
	const { globals: window, frames, addresses, resize } = browserGlobals(href, dom, opts);
	window.addEventListener = (type: string, fn: (event: unknown) => void) => {
		if (type === 'message') messageListeners.push(fn);
		if (type === 'keydown') keyListeners.push(fn);
	};
	window.window = window;
	window.parent = opts.framed === false ? window : parent;
	runInNewContext(bridgeHeadScript({ dashboardOrigin: DASHBOARD }), window);

	return {
		window,
		body: dom.body,
		observed: resize.observed,
		addresses,
		posted,
		resizes: () => posted.filter((p) => p.message.type === 'resize').map((p) => p.message.payload),
		style: () => dom.head.children.map((c) => c.textContent).join(''),
		/** Changes the body's height and lets the observer fire, as a layout change would. */
		setHeight(height: number) {
			dom.body.height = height;
			resize.fireAll();
		},
		flushFrames: () => frames.splice(0).forEach((fn) => fn()),
		setMarker: (marker: FakeElement | null) => (dom.state.marker = marker),
		deliver: (data: unknown, origin = DASHBOARD, source: unknown = parent) =>
			messageListeners.forEach((fn) => fn({ data, origin, source })),
		/** A key pressed while focus is inside the frame. */
		press: (key: string, init: { defaultPrevented?: boolean; isComposing?: boolean; keyCode?: number } = {}) =>
			keyListeners.forEach((fn) => fn({ key, defaultPrevented: false, isComposing: false, keyCode: 27, ...init })),
		/** Opens a native modal dialog in the app's page, or null to close it. */
		setNativeModal: (modal: unknown) => (dom.state.modal = modal),
		/** Moves focus to an element whose closest `[aria-modal="true"]` ancestor is `modal` (null: none). */
		focusInside: (modal: unknown) => (dom.state.activeElement = { closest: () => modal }),
		documentElement: dom.document.documentElement,
		bodyElement: dom.body,
		closes: () => posted.filter((p) => p.message.type === 'close'),
		domContentLoaded: dom.loaded,
		bodyArrives: dom.bodyArrives,
	};
}

const extensionState = (clamped: unknown) => ({ source: 'opencals-app-bridge', v: 1, type: 'extension-state', payload: { clamped } });

describe('head script in an extension frame', () => {
	it('reports the content height once per animation frame, rounded up', () => {
		const f = extensionFrame(EXT);
		f.setHeight(100.2);
		f.setHeight(140.5);
		f.setHeight(180.1);
		expect(f.resizes()).toEqual([]);

		f.flushFrames();
		expect(f.resizes()).toEqual([{ height: 181 }]);
	});

	it('reports a shrink as well as a growth, and nothing when the height did not change', () => {
		const f = extensionFrame(EXT);
		for (const height of [900, 120, 120]) {
			f.setHeight(height);
			f.flushFrames();
		}
		expect(f.resizes().map((r) => r.height)).toEqual([900, 120]);
	});

	it('lets the content scroll only while the dashboard says it is clamped', () => {
		const f = extensionFrame(EXT);
		expect(f.style()).toContain('html{overflow:hidden!important}');

		f.deliver(extensionState(true));
		expect(f.style()).toContain('html{overflow:auto!important}');

		f.deliver(extensionState(false));
		expect(f.style()).toContain('html{overflow:hidden!important}');
	});

	it('grows to 900, shrinks to 120, and scrolls only while clamped', () => {
		const f = extensionFrame(EXT);
		f.setHeight(900);
		f.flushFrames();
		f.deliver(extensionState(true));
		expect(f.style()).toContain('overflow:auto');

		f.setHeight(120);
		f.flushFrames();
		f.deliver(extensionState(false));
		expect(f.resizes().map((r) => r.height)).toEqual([900, 120]);
		expect(f.style()).toContain('overflow:hidden');
	});

	it('takes extension-state only from the dashboard window and origin', () => {
		const f = extensionFrame(EXT);
		f.deliver(extensionState(true), 'https://evil.test');
		f.deliver(extensionState(true), DASHBOARD, {});
		f.deliver(extensionState('yes'));
		f.deliver({ ...extensionState(true), v: 2 });
		expect(f.style()).toContain('html{overflow:hidden!important}');
	});

	it('neutralises the app height rules on html and body so the body sizes to its content', () => {
		const sizing = 'html,body{height:auto!important;min-height:0!important}body{display:flow-root}';
		expect(extensionFrame(EXT).style()).toContain(sizing);
	});

	it('adds the body margins', () => {
		const f = extensionFrame(EXT, { bodyMargin: '8px' });
		f.setHeight(100);
		f.flushFrames();
		expect(f.resizes()).toEqual([{ height: 116 }]);
	});

	it('measures the marked content element once the app renders one', () => {
		const f = extensionFrame(EXT);
		const marker = new FakeElement();
		marker.height = 64.4;
		f.setMarker(marker);
		f.setHeight(500);
		f.flushFrames();

		expect(f.resizes()).toEqual([{ height: 65 }]);
		expect(f.observed.has(marker)).toBe(true);
		expect(f.observed.has(f.body)).toBe(true);
	});

	it('counts what sits above the marked element and the body padding below it', () => {
		const f = extensionFrame(EXT, { bodyMargin: '8px' });
		const marker = new FakeElement();
		marker.top = 8;
		marker.height = 200;
		f.setMarker(marker);
		f.setHeight(500);
		f.flushFrames();

		// 8 px above it, 200 px of content, then the marker's and the body's bottom margins (8 px each, as faked).
		expect(f.resizes()).toEqual([{ height: 224 }]);
	});

	it('carries the hidden state with every report, and drops the summary when shown again', () => {
		const f = extensionFrame(EXT);
		const extension = f.window.__opencalsBridge.extension;
		f.setHeight(40);
		f.flushFrames();
		extension.setHidden(true, 'x'.repeat(70));
		f.flushFrames();
		f.setHeight(44);
		f.flushFrames();
		extension.setHidden(false, 'ignored');
		f.flushFrames();

		const summary = 'x'.repeat(60);
		expect(f.resizes()).toEqual([
			{ height: 40 },
			{ height: 40, hidden: true, summary },
			{ height: 44, hidden: true, summary },
			{ height: 44 },
		]);
	});

	it('starts observing once the body exists', () => {
		const f = extensionFrame(EXT, { loading: true });
		expect(f.observed.size).toBe(0);

		f.domContentLoaded();
		expect(f.observed.has(f.body)).toBe(true);

		f.setHeight(72);
		f.flushFrames();
		expect(f.resizes()).toEqual([{ height: 72 }]);
	});

	it('starts as soon as the body is parsed, before DOMContentLoaded, and only once', () => {
		const f = extensionFrame(EXT, { loading: true });
		f.bodyArrives();
		expect(f.observed.has(f.body)).toBe(true);
		f.setHeight(30);
		f.flushFrames();

		f.domContentLoaded();
		f.flushFrames();
		expect(f.resizes()).toEqual([{ height: 30 }]);
	});

	it('posts only to the dashboard origin', () => {
		const f = extensionFrame(EXT);
		f.setHeight(10);
		f.flushFrames();
		expect(f.posted.map((p) => p.targetOrigin)).toEqual([DASHBOARD]);
	});

	it('keeps ext in the address and still removes id_token', () => {
		expect(extensionFrame(EXT).addresses).toEqual(['/extensions/meeting?store=s1&ext=1']);
	});
});

const context = (target?: string) => ({
	source: 'opencals-app-bridge',
	v: 1,
	type: 'context',
	payload: { storeId: 's1', locale: 'en', ...(target ? { extension: { target, handle: 'h', resourceId: 'r' } } : {}) },
});

describe('Esc inside an extension frame', () => {
	it('sends close without refresh once the context says it is an action', () => {
		const f = extensionFrame(EXT);
		f.press('Escape');
		expect(f.closes()).toEqual([]);

		f.deliver(context('appointment.details.action'));
		f.press('Escape');
		expect(f.closes()).toEqual([
			{ message: { source: 'opencals-app-bridge', v: 1, type: 'close', payload: {} }, targetOrigin: DASHBOARD },
		]);
	});

	it('does nothing in a block, for other keys, or for an Esc the app handled or an IME composition used', () => {
		const block = extensionFrame(EXT);
		block.deliver(context('appointment.details.block'));
		block.press('Escape');
		expect(block.closes()).toEqual([]);

		const action = extensionFrame(EXT);
		action.deliver(context('order.details.action'));
		action.press('Enter');
		action.press('Escape', { defaultPrevented: true });
		action.press('Escape', { isComposing: true });
		expect(action.closes()).toEqual([]);
	});

	it("leaves Esc to the app's own open modal: a native modal dialog or focus inside aria-modal", () => {
		const native = extensionFrame(EXT);
		native.deliver(context('appointment.details.action'));
		native.setNativeModal({});
		native.press('Escape');
		native.setNativeModal(null);
		expect(native.closes()).toEqual([]);
		native.press('Escape');
		expect(native.closes()).toHaveLength(1);

		const aria = extensionFrame(EXT);
		aria.deliver(context('appointment.details.action'));
		aria.focusInside({ role: 'dialog' });
		aria.press('Escape');
		expect(aria.closes()).toEqual([]);
	});

	it('still closes when aria-modal sits on the page itself, and never for the IME-ending key', () => {
		const f = extensionFrame(EXT);
		f.deliver(context('appointment.details.action'));
		f.press('Escape', { keyCode: 229 });
		expect(f.closes()).toEqual([]);

		f.focusInside(f.bodyElement);
		f.press('Escape');
		f.focusInside(f.documentElement);
		f.press('Escape');
		expect(f.closes()).toHaveLength(2);
	});

	it('takes the action context only from the dashboard window and origin', () => {
		const f = extensionFrame(EXT);
		f.deliver(context('appointment.details.action'), 'https://evil.test');
		f.deliver(context('appointment.details.action'), DASHBOARD, {});
		f.press('Escape');
		expect(f.closes()).toEqual([]);
	});

	it('never sends close from a full page, whatever its context says', () => {
		const f = extensionFrame(`${APP}/?id_token=t`);
		f.deliver(context('appointment.details.action'));
		f.press('Escape');
		expect(f.closes()).toEqual([]);
	});
});

describe('head script after a navigation inside an extension frame', () => {
	it('marks the frame on its first extension load', () => {
		expect(extensionFrame(EXT).window.name).toBe('opencals-extension');
	});

	it('stays an extension in a later document without ext', () => {
		const f = extensionFrame(`${APP}/extensions/meeting/saved`, { name: 'opencals-extension' });
		f.setHeight(90);
		f.flushFrames();
		expect(f.resizes()).toEqual([{ height: 90 }]);
		expect(f.window.__opencalsBridge).toHaveProperty('extension');
	});

	it('keeps a name the app set itself', () => {
		expect(extensionFrame(EXT, { name: 'app-frame' }).window.name).toBe('app-frame');
	});
});

describe('head script without ext=1', () => {
	it.each([`${APP}/?id_token=t`, `${APP}/?ext=0`, `${APP}/?ext=true`])('adds no observer, style or extension bridge for %s', (href) => {
		const f = extensionFrame(href);
		f.setHeight(300);
		f.flushFrames();

		expect(f.resizes()).toEqual([]);
		expect(f.style()).toBe('');
		expect(f.observed.size).toBe(0);
		expect(Object.keys(f.window.__opencalsBridge)).toEqual(['dashboardOrigin', 'getToken', 'refreshToken', 'fetch']);
	});

	it('does nothing for ext=1 outside a frame', () => {
		const f = extensionFrame(EXT, { framed: false });
		f.setHeight(300);
		f.flushFrames();
		expect(f.style()).toBe('');
		expect(f.window.__opencalsBridge).not.toHaveProperty('extension');
	});
});
