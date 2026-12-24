import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLL_INTERVAL_MS } from '../../src/internal/consent-poll';
import {
	CLOSED_CHECK_MS,
	CLOSED_GRACE_MS,
	waitForConsent,
	type ConsentWaitOutcome,
} from '../../src/internal/consent-wait';

type Answer = 'pending' | 'connected' | 'failed' | 'unreachable';

/**
 * A wait on real `setTimeout`s under fake timers, against a fake popup whose `closed` the test flips and a status
 * route that answers `server.answer` (an ask is recorded with the fake time it was made at).
 */
function flow() {
	const popup = { closed: false };
	const server = { answer: 'pending' as Answer, asks: [] as number[] };
	let current = true;
	let result: ConsentWaitOutcome | null | undefined;
	const start = Date.now();

	const done = waitForConsent({
		state: 's'.repeat(43),
		statusPath: '/api/google/consent-status',
		fetch: (async () => {
			server.asks.push(Date.now() - start);

			switch (server.answer) {
				case 'unreachable':
					throw new TypeError('Failed to fetch');
				case 'failed':
					return Response.json({ status: 'failed', reason: 'denied' });
				default:
					return Response.json({ status: server.answer });
			}
		}) as typeof fetch,
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		now: Date.now,
		isCurrent: () => current,
		isPopupClosed: () => popup.closed,
	}).then((outcome) => {
		result = outcome;
	});

	return {
		popup,
		server,
		done,
		result: () => result,
		supersede: () => {
			current = false;
		},
	};
}

describe('waiting for the consent while watching the popup', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('goes back to idle with the popup_closed notice when the popup closes and the server still has no outcome', async () => {
		const wait = flow();
		await vi.advanceTimersByTimeAsync(3_000);

		wait.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS);
		const closedSeenAt = 3_000 + CLOSED_CHECK_MS;

		await vi.advanceTimersByTimeAsync(CLOSED_GRACE_MS - 1);
		expect(wait.result()).toBeUndefined();

		await vi.advanceTimersByTimeAsync(1);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'idle', notice: 'popup_closed' });
		// The last ask is the final one, made once the grace is over.
		expect(wait.server.asks.at(-1)).toBe(closedSeenAt + CLOSED_GRACE_MS);
	});

	it('keeps the connection when it lands as the popup closes: the final ask finds it', async () => {
		const wait = flow();
		wait.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS);
		// The callback finishes after the last regular ask of the grace, just before the final one.
		await vi.advanceTimersByTimeAsync(CLOSED_GRACE_MS - 1);
		expect(wait.server.asks).toEqual([POLL_INTERVAL_MS]);
		wait.server.answer = 'connected';

		await vi.advanceTimersByTimeAsync(1);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'connected' });
		expect(wait.server.asks).toEqual([POLL_INTERVAL_MS, CLOSED_CHECK_MS + CLOSED_GRACE_MS]);
	});

	it('keeps the connection a regular poll finds during the grace, without a final ask', async () => {
		const wait = flow();
		wait.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS);
		wait.server.answer = 'connected';

		await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - CLOSED_CHECK_MS);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'connected' });
		expect(wait.server.asks).toEqual([POLL_INTERVAL_MS]);
	});

	it('shows the server’s failure, not the notice, when the flow failed as the popup closed', async () => {
		const wait = flow();
		wait.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS);
		await vi.advanceTimersByTimeAsync(CLOSED_GRACE_MS - 600);
		wait.server.answer = 'failed';

		await vi.advanceTimersByTimeAsync(600);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'failed', reason: 'denied' });
	});

	it('goes back to idle when the final ask can’t reach the server', async () => {
		const wait = flow();
		wait.popup.closed = true;
		wait.server.answer = 'unreachable';

		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS + CLOSED_GRACE_MS);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'idle', notice: 'popup_closed' });
	});

	it('keeps waiting while the popup is open, and ends with the server’s outcome', async () => {
		const wait = flow();
		await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);
		expect(wait.result()).toBeUndefined();

		wait.server.answer = 'connected';
		await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
		await wait.done;

		expect(wait.result()).toEqual({ phase: 'connected' });
	});

	it('ends with nothing when a new click supersedes it during the grace', async () => {
		const wait = flow();
		wait.popup.closed = true;
		await vi.advanceTimersByTimeAsync(CLOSED_CHECK_MS);
		wait.supersede();
		const asks = wait.server.asks.length;

		await vi.advanceTimersByTimeAsync(CLOSED_GRACE_MS + POLL_INTERVAL_MS);
		await wait.done;

		expect(wait.result()).toBeNull();
		expect(wait.server.asks).toHaveLength(asks);
	});
});
