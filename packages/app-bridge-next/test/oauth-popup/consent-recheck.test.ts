import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	followConsent,
	RECHECK_INTERVAL_MS,
	RECHECK_LIMIT_MS,
	recheckConsent,
} from '../../src/internal/consent-recheck';
import { CLOSED_CHECK_MS, CLOSED_GRACE_MS, type ConsentWaitOutcome } from '../../src/internal/consent-wait';
import type { OAuthPopupOutcomePhase } from '../../src/react/types';

type Answer = 'pending' | 'connected' | 'denied' | 'forgotten' | 'unreachable';

/** A recheck on real `setTimeout`s under fake timers, against a status route that answers `server.answer`. */
function recheck() {
	const server = { answer: 'pending' as Answer, asks: [] as number[] };
	let current = true;
	let result: OAuthPopupOutcomePhase | null | undefined;
	const start = Date.now();

	const done = recheckConsent({
		state: 's'.repeat(43),
		statusPath: '/api/zoom/consent-status',
		fetch: (async () => {
			server.asks.push(Date.now() - start);

			switch (server.answer) {
				case 'unreachable':
					throw new TypeError('Failed to fetch');
				case 'forgotten':
					return Response.json({ error: 'not_found' }, { status: 404 });
				case 'denied':
					return Response.json({ status: 'failed', reason: 'denied' });
				default:
					return Response.json({ status: server.answer });
			}
		}) as typeof fetch,
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		now: Date.now,
		isCurrent: () => current,
	}).then((outcome) => {
		result = outcome;
	});

	return {
		server,
		done,
		result: () => result,
		supersede: () => {
			current = false;
		},
	};
}

describe('asking again after the popup read closed', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('finds a sign-in finished in a window that only read closed, asking every 5 seconds', async () => {
		const wait = recheck();
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS * 3);
		expect(wait.result()).toBeUndefined();

		wait.server.answer = 'connected';
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'connected' });
		expect(wait.server.asks).toEqual([5_000, 10_000, 15_000, 20_000]);
	});

	it('shows a failure the server reports', async () => {
		const wait = recheck();
		wait.server.answer = 'denied';

		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'failed', reason: 'denied' });
	});

	it('keeps asking through requests that fail', async () => {
		const wait = recheck();
		wait.server.answer = 'unreachable';
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS * 2);

		wait.server.answer = 'connected';
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'connected' });
	});

	it('stops quietly, keeping the closed notice, once the server forgot the flow', async () => {
		const wait = recheck();
		wait.server.answer = 'forgotten';

		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS);
		await wait.done;
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS * 4);

		expect(wait.result()).toBeNull();
		expect(wait.server.asks).toHaveLength(1);
	});

	it('stops quietly after 10 minutes without an outcome', async () => {
		const wait = recheck();

		await vi.advanceTimersByTimeAsync(RECHECK_LIMIT_MS);
		await wait.done;
		const asks = wait.server.asks.length;
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS * 4);

		expect(wait.result()).toBeNull();
		expect(asks).toBe(RECHECK_LIMIT_MS / RECHECK_INTERVAL_MS);
		expect(wait.server.asks).toHaveLength(asks);
	});

	it('stops without asking again once a new click or leaving the page supersedes it', async () => {
		const wait = recheck();
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS);
		wait.supersede();
		wait.server.answer = 'connected';

		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS * 4);
		await wait.done;

		expect(wait.result()).toBeNull();
		expect(wait.server.asks).toHaveLength(1);
	});
});

describe('following a flow whose popup read closed while it was still open', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	function follow() {
		const popup = { closed: false };
		const server = { answer: 'pending' as 'pending' | 'connected' };
		const shown: ConsentWaitOutcome[] = [];
		let current = true;

		const done = followConsent(
			{
				state: 's'.repeat(43),
				statusPath: '/api/zoom/consent-status',
				fetch: (async () => Response.json({ status: server.answer })) as typeof fetch,
				sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
				now: Date.now,
				isCurrent: () => current,
				isPopupClosed: () => popup.closed,
			},
			(phase) => shown.push(phase),
		);

		return {
			popup,
			server,
			shown,
			done,
			supersede: () => {
				current = false;
			},
		};
	}

	it('shows the closed notice, then the connection the member finished afterwards', async () => {
		const flow = follow();
		flow.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS + CLOSED_GRACE_MS);
		expect(flow.shown).toEqual([{ phase: 'idle', notice: 'popup_closed' }]);

		flow.server.answer = 'connected';
		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS);
		await flow.done;

		expect(flow.shown).toEqual([{ phase: 'idle', notice: 'popup_closed' }, { phase: 'connected' }]);
	});

	it('shows nothing more once a new click supersedes it after the notice', async () => {
		const flow = follow();
		flow.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS + CLOSED_GRACE_MS);
		flow.supersede();
		flow.server.answer = 'connected';

		await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS * 2);
		await flow.done;

		expect(flow.shown).toEqual([{ phase: 'idle', notice: 'popup_closed' }]);
	});
});
