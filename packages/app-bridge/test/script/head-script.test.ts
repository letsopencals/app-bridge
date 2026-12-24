import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { jsonForInlineScript } from '../../src/internal/inline-json';
import { bridgeHeadScript } from '../../src/script/index';

const DASHBOARD = 'https://app.opencals.test';
const APP = 'https://rules.apps.test';

/** A token whose lifetime is `lifetimeSec`, issued `skewSec` seconds away from the local clock. */
function jwt(lifetimeSec: number, skewSec = 0): string {
	const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
	const iat = Math.floor(Date.now() / 1000) + skewSec;
	return `${part({ alg: 'ES256' })}.${part({ iat, exp: iat + lifetimeSec })}.sig`;
}

interface Frame {
	window: Record<string, any>;
	fetchCalls: { input: unknown; headers: Headers }[];
	posted: { message: any; targetOrigin: string }[];
	replaceState: ReturnType<typeof vi.fn<[unknown, string, string], void>>;
	deliver(data: unknown, origin?: string, source?: unknown): void;
	reply(token: string, origin?: string): void;
}

/** Runs the head script in a fake browser window framed by `parent`, with a recording `fetch`. */
function frame(href: string, opts: { framed?: boolean; respond?: (call: number) => number } = {}): Frame {
	const listeners: ((event: unknown) => void)[] = [];
	const fetchCalls: Frame['fetchCalls'] = [];
	const posted: Frame['posted'] = [];
	const parent = { postMessage: (message: any, targetOrigin: string) => posted.push({ message, targetOrigin }) };
	const location = { href, origin: new URL(href).origin };
	const replaceState = vi.fn((_state: unknown, _title: string, url: string) => {
		location.href = new URL(url, location.href).href;
	});
	const window: Record<string, any> = {
		location,
		history: { state: { tree: 1 }, replaceState },
		addEventListener: (type: string, fn: (event: unknown) => void) => type === 'message' && listeners.push(fn),
		fetch: (input: RequestInfo | URL, init?: RequestInit) => {
			const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
			fetchCalls.push({ input, headers });
			return Promise.resolve(new Response(null, { status: opts.respond ? opts.respond(fetchCalls.length) : 200 }));
		},
		URL,
		Headers,
		Request,
		Response,
		ReadableStream,
		atob,
		setTimeout,
		clearTimeout,
	};
	window.window = window;
	window.parent = opts.framed === false ? window : parent;
	runInNewContext(bridgeHeadScript({ dashboardOrigin: DASHBOARD }), window);
	const deliver = (data: unknown, origin = DASHBOARD, source: unknown = parent) => listeners.forEach((fn) => fn({ data, origin, source }));
	const reply = (token: string, origin = DASHBOARD) => {
		const request = posted[posted.length - 1].message;
		deliver({ source: 'opencals-app-bridge', v: 1, type: 'session-token', id: request.id, payload: { token, expiresAt: 'x' } }, origin);
	};
	return { window, fetchCalls, posted, replaceState, deliver, reply };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('bridgeHeadScript output', () => {
	it('bakes in the JSON-encoded origin and nothing that can close the script element', () => {
		const script = bridgeHeadScript({ dashboardOrigin: DASHBOARD });
		expect(script).toContain(`})("${DASHBOARD}");`);
		expect(script).not.toContain('<');
	});

	it('drops one trailing slash from the origin', () => {
		expect(bridgeHeadScript({ dashboardOrigin: `${DASHBOARD}/` })).toContain(`})("${DASHBOARD}");`);
	});

	it.each([
		'https://app.opencals.test//',
		'https://app.opencals.test/path',
		'https://*.opencals.test',
		'https://a.com;sandbox',
		'https://a.com sandbox',
		'http://app.opencals.test',
		'"</script><script>alert(1)</script>',
		'https://app.opencals.test"</script>',
		'javascript:alert(1)',
		'app.opencals.test',
		'',
	])('refuses the origin %j', (dashboardOrigin) => {
		expect(() => bridgeHeadScript({ dashboardOrigin })).toThrow(TypeError);
	});

	it('escapes values that could break out of an inline script', () => {
		const lineBreaks = String.fromCharCode(0x2028) + String.fromCharCode(0x2029);
		const out = jsonForInlineScript(`</script><!--${lineBreaks}`);
		expect(out).toBe('"\\u003c/script>\\u003c!--\\u2028\\u2029"');
		expect(JSON.parse(out)).toBe(`</script><!--${lineBreaks}`);
	});
});

describe('head script in a frame', () => {
	it('removes id_token from the address at once and keeps the rest of the URL and history state', () => {
		const f = frame(`${APP}/rules?store=s1&id_token=${jwt(60)}&locale=en#top`);
		expect(f.replaceState).toHaveBeenCalledTimes(1);
		expect(f.replaceState).toHaveBeenCalledWith({ tree: 1 }, '', '/rules?store=s1&locale=en#top');
		expect(f.window.location.href).not.toContain('id_token');
	});

	it('leaves a URL without id_token alone', () => {
		expect(frame(`${APP}/rules?store=s1`).replaceState).not.toHaveBeenCalled();
	});

	it('adds the Bearer token to same-origin fetches and keeps their headers', async () => {
		const token = jwt(60);
		const f = frame(`${APP}/?id_token=${token}`);
		await f.window.fetch('/rules?_rsc=1', { headers: { RSC: '1', 'Next-Router-State-Tree': 'x' } });
		await f.window.fetch('', { method: 'POST', headers: { 'Next-Action': 'abc' } });
		await f.window.fetch(new URL(`${APP}/api/rules`));
		await f.window.fetch(new Request(`${APP}/api/x`, { headers: { 'X-Custom': '1' } }));
		expect(f.fetchCalls.map((c) => c.headers.get('authorization'))).toEqual(Array(4).fill(`Bearer ${token}`));
		expect(f.fetchCalls[0].headers.get('rsc')).toBe('1');
		expect(f.fetchCalls[1].headers.get('next-action')).toBe('abc');
		expect(f.fetchCalls[3].headers.get('x-custom')).toBe('1');
		expect(f.posted).toHaveLength(0);
	});

	it('does not add the token to other origins or replace an Authorization the app set', async () => {
		const f = frame(`${APP}/?id_token=${jwt(60)}`);
		await f.window.fetch('https://api.example.com/x');
		await f.window.fetch(`${DASHBOARD}/x`);
		await f.window.fetch('/x', { headers: { Authorization: 'Bearer mine' } });
		expect(f.fetchCalls.map((c) => c.headers.get('authorization'))).toEqual([null, null, 'Bearer mine']);
	});

	it('asks only the dashboard origin for a new token when the current one is within 10 s of expiry', async () => {
		const f = frame(`${APP}/?id_token=${jwt(5)}`);
		const pendingFetch = f.window.fetch('/x');
		await tick();
		expect(f.posted).toHaveLength(1);
		expect(f.posted[0].targetOrigin).toBe(DASHBOARD);
		expect(f.posted[0].message).toMatchObject({ source: 'opencals-app-bridge', v: 1, type: 'session-token', id: expect.any(String) });
		const fresh = jwt(60);
		f.reply(fresh);
		await pendingFetch;
		expect(f.fetchCalls[0].headers.get('authorization')).toBe(`Bearer ${fresh}`);
	});

	it('times expiry from receipt, so a local clock that is off does not matter', async () => {
		const behind = jwt(60, -3600);
		const ahead = jwt(60, 3600);
		const f = frame(`${APP}/?id_token=${behind}`);
		await f.window.fetch('/x');
		expect(f.posted).toHaveLength(0);
		expect(f.fetchCalls[0].headers.get('authorization')).toBe(`Bearer ${behind}`);
		const g = frame(`${APP}/?id_token=${ahead}`);
		await g.window.fetch('/x');
		await g.window.fetch('/y');
		expect(g.posted).toHaveLength(0);
	});

	it('asks for a token before use when the one it has carries no iat', async () => {
		const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
		const f = frame(`${APP}/?id_token=${part({ alg: 'ES256' })}.${part({ exp: Math.floor(Date.now() / 1000) + 60 })}.sig`);
		void f.window.fetch('/x');
		await tick();
		expect(f.posted).toHaveLength(1);
	});

	it('shares one token request between concurrent fetches', async () => {
		const f = frame(`${APP}/`);
		const all = Promise.all([f.window.fetch('/a'), f.window.fetch('/b'), f.window.__opencalsBridge.getToken()]);
		await tick();
		expect(f.posted).toHaveLength(1);
		f.reply(jwt(60));
		await all;
		expect(f.fetchCalls).toHaveLength(2);
	});

	it('ignores replies from another origin, another window or with an unknown id', async () => {
		const f = frame(`${APP}/`);
		let settled = false;
		const token = f.window.__opencalsBridge.getToken().then((t: string) => ((settled = true), t));
		await tick();
		const id = f.posted[0].message.id;
		const reply = (extra: Record<string, unknown>) => ({ source: 'opencals-app-bridge', v: 1, type: 'session-token', id, payload: { token: 'evil', expiresAt: 'x' }, ...extra });
		f.deliver(reply({}), 'https://evil.test');
		f.deliver(reply({}), DASHBOARD, {});
		f.deliver(reply({ id: 'other' }));
		await tick();
		expect(settled).toBe(false);
		const good = jwt(60);
		f.reply(good);
		await expect(token).resolves.toBe(good);
	});

	it('retries a same-origin 401 once with a fresh token through the exposed fetch', async () => {
		const f = frame(`${APP}/?id_token=${jwt(60)}`, { respond: (n) => (n === 1 ? 401 : 200) });
		const result = f.window.__opencalsBridge.fetch('/api/rules', { method: 'POST', body: 'x' });
		await tick();
		await tick();
		expect(f.posted).toHaveLength(1);
		const fresh = jwt(60);
		f.reply(fresh);
		const response = await result;
		expect(response.status).toBe(200);
		expect(f.fetchCalls).toHaveLength(2);
		expect(f.fetchCalls[1].headers.get('authorization')).toBe(`Bearer ${fresh}`);
	});

	it('retries a same-origin 401 once through the patched window.fetch, as when the URL token expired before the script ran', async () => {
		const f = frame(`${APP}/?id_token=${jwt(60)}`, { respond: () => 401 });
		const result = f.window.fetch('/rules?_rsc=1', { headers: { RSC: '1' } });
		await tick();
		await tick();
		expect(f.posted).toHaveLength(1);
		const fresh = jwt(60);
		f.reply(fresh);
		const response = await result;
		expect(response.status).toBe(401);
		expect(f.fetchCalls).toHaveLength(2);
		expect(f.fetchCalls[1].headers.get('authorization')).toBe(`Bearer ${fresh}`);
		expect(f.fetchCalls[1].headers.get('rsc')).toBe('1');
	});

	it('replays a Request body on the retry', async () => {
		const f = frame(`${APP}/?id_token=${jwt(60)}`, { respond: (n) => (n === 1 ? 401 : 200) });
		const result = f.window.fetch(new Request(`${APP}/api/rules`, { method: 'POST', body: 'payload' }));
		await tick();
		await tick();
		f.reply(jwt(60));
		expect((await result).status).toBe(200);
		expect(f.fetchCalls).toHaveLength(2);
		expect(await (f.fetchCalls[1].input as Request).text()).toBe('payload');
	});

	it('returns the 401 without a retry when the body is a stream', async () => {
		const f = frame(`${APP}/?id_token=${jwt(60)}`, { respond: () => 401 });
		const body = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('x')), c.close()) });
		const response = await f.window.fetch('/api/upload', { method: 'POST', body, duplex: 'half' });
		expect(response.status).toBe(401);
		expect(f.fetchCalls).toHaveLength(1);
		expect(f.posted).toHaveLength(0);
	});

	it('returns the 401 without a retry when the app set its own Authorization or the request goes elsewhere', async () => {
		const f = frame(`${APP}/?id_token=${jwt(60)}`, { respond: () => 401 });
		expect((await f.window.fetch('/x', { headers: { Authorization: 'Bearer mine' } })).status).toBe(401);
		expect((await f.window.fetch('https://api.example.com/x')).status).toBe(401);
		expect(f.fetchCalls).toHaveLength(2);
		expect(f.posted).toHaveLength(0);
	});

	it('exposes a frozen bridge that app code cannot replace', () => {
		const f = frame(`${APP}/`);
		const bridge = f.window.__opencalsBridge;
		expect(bridge.dashboardOrigin).toBe(DASHBOARD);
		expect(Object.isFrozen(bridge)).toBe(true);
		expect(() => (f.window.__opencalsBridge = { dashboardOrigin: 'https://evil.test' })).toThrow(TypeError);
		expect(() => Object.defineProperty(f.window, '__opencalsBridge', { value: {} })).toThrow(TypeError);
		expect(f.window.__opencalsBridge).toBe(bridge);
	});

	it('does not ask for tokens outside a frame and sends fetches without one', async () => {
		const f = frame(`${APP}/`, { framed: false });
		await expect(f.window.__opencalsBridge.getToken()).rejects.toThrow();
		await f.window.fetch('/x');
		expect(f.fetchCalls[0].headers.get('authorization')).toBeNull();
		expect(f.posted).toHaveLength(0);
	});
});
