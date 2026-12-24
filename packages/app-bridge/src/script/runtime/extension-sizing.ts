import { BRIDGE_SOURCE, BRIDGE_VERSION } from '../../protocol/constants';
import type { ResizePayload } from '../../protocol/types';
import type { OpencalsExtensionBridge } from '../types';

/** An app may mark the element that holds its content; without one the body is measured. */
const CONTENT_MARKER = '[data-opencals-extension]';
const SUMMARY_MAX = 60;
/** How long a size report waits when the browser holds back animation frames, as it may for a collapsed frame. */
const FALLBACK_DELAY_MS = 50;

/*
 * The body sizes to its content, whatever height rules the app set, so the measurement shrinks as well as grows.
 * `flow-root` keeps the first and last child's margins inside the body. The page itself never scrolls unless the
 * dashboard says the content is cut to its maximum height.
 */
const SIZING_STYLE = 'html,body{height:auto!important;min-height:0!important}body{display:flow-root}';

/** Set on the frame's window by its first extension load, which keeps it across the frame's later documents. */
const EXTENSION_WINDOW_NAME = 'opencals-extension';

/**
 * True when the dashboard opened this frame as an extension: `ext=1` in the first load's URL. A later document in
 * the same frame (a form post, a redirect, a plain link) has no `ext`, so the first load marks the frame's
 * `window.name`, which outlives navigations within that frame and nothing else: the dashboard makes a new frame
 * for every block, action and full page.
 */
export function isExtensionLoad(): boolean {
	try {
		if (new URL(window.location.href).searchParams.get('ext') === '1') {
			if (!window.name) window.name = EXTENSION_WINDOW_NAME;
			return true;
		}
		return window.name === EXTENSION_WINDOW_NAME;
	} catch {
		return false;
	}
}

/** The sizing style in the page: `setClamped` switches scrolling on while the content is cut. */
interface SizingStyle {
	setClamped(clamped: boolean): void;
	/** Puts the style back when a client re-render of `<head>` removed it. */
	keep(): void;
}

function injectSizingStyle(): SizingStyle {
	const style = document.createElement('style');
	const attach = () => (document.head || document.documentElement).appendChild(style);
	const setClamped = (clamped: boolean) => {
		const overflow = clamped ? 'auto' : 'hidden';
		style.textContent = SIZING_STYLE + 'html{overflow:' + overflow + '!important}';
	};
	setClamped(false);
	attach();
	return {
		setClamped,
		keep() {
			if (style.isConnected === false) attach();
		},
	};
}

/**
 * Calls `start` once the body exists. The head script runs before it is parsed, and `DOMContentLoaded` can come
 * long after on a streamed page, so the body's arrival is watched; the event stays as a backstop.
 */
function whenBodyExists(start: () => void): void {
	let started = false;
	const startOnce = () => {
		if (started || !document.body) return;
		started = true;
		watcher.disconnect();
		start();
	};
	const watcher = new MutationObserver(startOnce);
	if (document.body) return startOnce();

	watcher.observe(document.documentElement, { childList: true });
	document.addEventListener('DOMContentLoaded', startOnce);
}

/** The body's height with its vertical margins. */
function bodyHeight(): number {
	const body = document.body;
	if (!body) return 0;
	const style = getComputedStyle(body);
	const margins = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
	return body.getBoundingClientRect().height + margins;
}

/**
 * How far down the page the marked content reaches: its bottom from the top of the document, then its own bottom
 * margin and whatever the body adds below it. Anything above it (the body's margin and padding, an app header)
 * counts, so the frame is never cut short of the content's end.
 */
function markerBottom(marker: Element): number {
	const px = (value: string) => parseFloat(value) || 0;
	const own = getComputedStyle(marker);
	const bottom = marker.getBoundingClientRect().bottom + (window.scrollY || 0) + px(own.marginBottom);
	const body = document.body;
	if (!body) return bottom;
	const style = getComputedStyle(body);
	return bottom + px(style.paddingBottom) + px(style.borderBottomWidth) + px(style.marginBottom);
}

/** Calls `run` once on the next animation frame, or after a short delay when frames are held back. */
function onNextFrame(run: () => void): void {
	let frame = 0;
	const timer = setTimeout(() => {
		cancelAnimationFrame(frame);
		run();
	}, FALLBACK_DELAY_MS);
	frame = requestAnimationFrame(() => {
		clearTimeout(timer);
		run();
	});
}

/** Watches the body and, once the app renders it, the marked content element; `measure` reads the height to report. */
function observeContent(onChange: () => void): { start(): void; measure(): number } {
	let observer: ResizeObserver | null = null;
	let observedMarker: Element | null = null;

	function markerToMeasure(): Element | null {
		const marker = document.querySelector(CONTENT_MARKER);
		const isNew = marker !== null && marker !== observedMarker;
		if (isNew && observer) {
			if (observedMarker) observer.unobserve(observedMarker);
			observer.observe(marker);
			observedMarker = marker;
		}
		return marker;
	}

	return {
		start() {
			observer = new ResizeObserver(onChange);
			observer.observe(document.body);
			onChange();
		},
		measure() {
			const marker = markerToMeasure();
			return marker ? markerBottom(marker) : bodyHeight();
		},
	};
}

/** True for an `extension-state` message with a boolean `clamped`. */
function isExtensionState(data: any): boolean {
	const isBridge = data && data.source === BRIDGE_SOURCE && data.v === BRIDGE_VERSION;
	return isBridge && data.type === 'extension-state' && !!data.payload && typeof data.payload.clamped === 'boolean';
}

/**
 * Starts measuring this page for the dashboard. It observes the content and posts `resize` to `window.parent` at
 * `dashboardOrigin` at most once per animation frame, each report carrying the whole state. It follows
 * `extension-state` from that window and origin to let the content scroll while it is cut. It moves no element the
 * app rendered, so hydration is untouched.
 */
export function installExtensionSizing(dashboardOrigin: string): OpencalsExtensionBridge {
	const style = injectSizingStyle();
	let hidden = false;
	let summary: string | undefined;
	let lastReport = '';
	let scheduled = false;

	function report(): void {
		scheduled = false;
		style.keep();
		const payload: ResizePayload = { height: Math.ceil(content.measure()) };
		if (hidden) payload.hidden = true;
		if (hidden && summary) payload.summary = summary;

		const key = JSON.stringify(payload);
		if (key === lastReport) return;
		lastReport = key;
		const message = { source: BRIDGE_SOURCE, v: BRIDGE_VERSION, type: 'resize', payload: payload };
		window.parent.postMessage(message, dashboardOrigin);
	}

	function schedule(): void {
		if (scheduled) return;
		scheduled = true;
		onNextFrame(report);
	}

	const content = observeContent(schedule);
	window.addEventListener('message', (event: MessageEvent) => {
		const fromDashboard = event.source === window.parent && event.origin === dashboardOrigin;
		if (fromDashboard && isExtensionState(event.data)) style.setClamped(event.data.payload.clamped);
	});

	whenBodyExists(content.start);

	return Object.freeze({
		setHidden(nextHidden: boolean, nextSummary?: string): void {
			hidden = nextHidden === true;
			summary = typeof nextSummary === 'string' ? Array.from(nextSummary).slice(0, SUMMARY_MAX).join('') : undefined;
			schedule();
		},
	});
}
