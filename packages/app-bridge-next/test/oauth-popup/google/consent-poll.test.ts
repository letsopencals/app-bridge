import { describe, expect, it } from 'vitest';
import { MAX_POLL_BACKOFF_MS, POLL_INTERVAL_MS, POLL_LIMIT_MS, pollConsent } from './consent-poll';

/** A poll against scripted answers on a fake clock; records the waits. */
function scripted(answers: Array<() => Response | Promise<Response>>, isCurrent = () => true) {
	let now = 0;
	const waits: number[] = [];
	const fetchImpl = (async () => {
		const next = answers.shift();
		return next ? next() : Response.json({ status: 'pending' });
	}) as typeof fetch;

	const run = () =>
		pollConsent({
			state: 's'.repeat(43),
			fetch: fetchImpl,
			sleep: async (ms) => {
				waits.push(ms);
				now += ms;
			},
			now: () => now,
			isCurrent,
		});

	return { run, waits };
}

describe('polling for the consent outcome', () => {
	it('keeps asking, with backoff, through failed and unreadable answers until the server has the outcome', async () => {
		const { run, waits } = scripted([
			() => new Response('<html>Bad gateway</html>', { status: 502 }),
			() => new Response('not json', { status: 200 }),
			() => Promise.reject(new TypeError('Failed to fetch')),
			() => Response.json({ status: 'pending' }),
			() => Response.json({ status: 'connected' }),
		]);

		expect(await run()).toEqual({ phase: 'connected' });
		expect(waits).toEqual([
			POLL_INTERVAL_MS,
			POLL_INTERVAL_MS * 2,
			POLL_INTERVAL_MS * 4,
			POLL_INTERVAL_MS * 8,
			POLL_INTERVAL_MS,
		]);
	});

	it('waits at most the longest backoff between asks', async () => {
		const { run, waits } = scripted([
			...Array.from({ length: 8 }, () => () => new Response('down', { status: 503 })),
			() => Response.json({ status: 'failed', reason: 'denied' }),
		]);

		expect(await run()).toEqual({ phase: 'failed', reason: 'denied' });
		expect(Math.max(...waits)).toBe(MAX_POLL_BACKOFF_MS);
	});

	it('ends as expired when the server forgot the flow, or when the time runs out', async () => {
		expect(await scripted([() => Response.json({ error: 'unknown_state' }, { status: 404 })]).run()).toEqual({
			phase: 'failed',
			reason: 'expired',
		});

		const { run, waits } = scripted([]);
		expect(await run()).toEqual({ phase: 'failed', reason: 'expired' });
		expect(waits.reduce((sum, wait) => sum + wait, 0)).toBeGreaterThanOrEqual(POLL_LIMIT_MS);
	});

	it('stops without an outcome once another flow started', async () => {
		let current = true;
		const { run } = scripted(
			[
				() => {
					current = false;
					return Response.json({ status: 'pending' });
				},
			],
			() => current,
		);

		expect(await run()).toBeNull();
	});
});
