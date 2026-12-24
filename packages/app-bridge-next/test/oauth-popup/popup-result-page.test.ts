import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { oauthPopupPage } from '../../src/oauth-popup';

interface PageRun {
	html: string;
	timers: Array<{ ms: number; run: () => void }>;
	closed: () => boolean;
	focused: () => string | null;
	click: (id: string) => void;
}

/**
 * Runs the page's inline script as a browser would: top level in a global that is also `window`, with a fake
 * document holding the page's elements by id and a recorded `setTimeout`.
 */
async function runPage(response: Response): Promise<PageRun> {
	const html = await response.text();
	const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? '';
	const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1] as string);
	const listeners = new Map<string, () => void>();
	const timers: PageRun['timers'] = [];
	let closed = false;
	let focused: string | null = null;
	const element = (id: string) => ({
		addEventListener: (type: string, listener: () => void) => {
			if (type === 'click') listeners.set(id, listener);
		},
		focus: () => {
			focused = id;
		},
	});
	const global: Record<string, unknown> = {
		document: { getElementById: (id: string) => (ids.includes(id) ? element(id) : null) },
		setTimeout: (run: () => void, ms: number) => timers.push({ ms, run }),
		close: () => {
			closed = true;
		},
	};
	global.window = global;

	runInNewContext(script, global);

	return {
		html,
		timers,
		closed: () => closed,
		focused: () => focused,
		click: (id) => listeners.get(id)?.(),
	};
}

const FAILED = { title: 'Google was not connected', message: 'Something went wrong. Close this window and try again.' };

describe('the popup’s result pages', () => {
	it.each([400, 500])(
		'keeps a failure page (%i) open, with a focused Close button that closes the window',
		async (status) => {
			const page = await runPage(oauthPopupPage(FAILED, status));

			expect(page.timers).toEqual([]);
			expect(page.html).toContain('<button type="button" id="close">Close</button>');
			expect(page.html).toContain('Then go back to Opencals to try again.');
			expect(page.focused()).toBe('close');
			expect(page.closed()).toBe(false);

			page.click('close');

			expect(page.closed()).toBe(true);
		},
	);

	it('closes the success page by itself after 800 ms, with no Close button', async () => {
		const page = await runPage(oauthPopupPage({ title: 'Connected', message: 'You can close this window.' }, 200));

		expect(page.html).not.toContain('<button');
		expect(page.timers.map((timer) => timer.ms)).toEqual([800]);
		expect(page.closed()).toBe(false);

		page.timers[0]?.run();

		expect(page.closed()).toBe(true);
	});

	it.each([200, 400])(
		'follows a dark system scheme, declared before the styles so the page never flashes white (%i)',
		async (status) => {
			const html = await oauthPopupPage(FAILED, status).text();

			expect(html).toContain('<meta name="color-scheme" content="light dark">');
			expect(html).toContain(':root{color-scheme:light dark}');
			expect(html).toMatch(/@media \(prefers-color-scheme:dark\)\{body\{background:#09090b;color:#fafafa\}/);
			expect(html.indexOf('name="color-scheme"')).toBeLessThan(html.indexOf('<style>'));
		},
	);
});
