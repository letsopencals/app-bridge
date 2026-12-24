import { afterEach, describe, expect, it, vi } from 'vitest';

const DASHBOARD = 'https://app.opencals.test';
const FRAME_URL = 'https://app.example.test/extensions/note?store=s1&locale=en&host=h&ext=1';

/** A framed window, as an extension (with the head script's extension bridge) or a full page. */
function installFrame(
	extension: boolean,
	refreshToken: () => Promise<string>,
	sessionStorage: Pick<Storage, 'getItem' | 'setItem'> = memoryStorage(),
) {
	const bridge = {
		dashboardOrigin: DASHBOARD,
		refreshToken: vi.fn(refreshToken),
		...(extension ? { extension: { setHidden() {} } } : {}),
	};
	vi.stubGlobal('window', { parent: {}, __opencalsBridge: bridge, location: { href: FRAME_URL }, sessionStorage });
	return bridge;
}

/** A tab's session storage, kept across the documents of a test. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
	const items = new Map<string, string>();
	return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

/** The module fresh, as a new document loads it. */
async function freshDocument() {
	vi.resetModules();
	return import('../../src/internal/extension-frame');
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('reloadWithFreshToken', () => {
	it('asks the dashboard once and reloads with the token as the first load carries it, ext=1 kept', async () => {
		const bridge = installFrame(true, async () => 'fresh-token');
		const { reloadWithFreshToken } = await freshDocument();
		const load = vi.fn();

		await reloadWithFreshToken(load);
		await reloadWithFreshToken(load);

		expect(bridge.refreshToken).toHaveBeenCalledTimes(1);
		expect(load).toHaveBeenCalledTimes(1);
		const url = new URL(load.mock.calls[0]![0] as string);
		expect(url.pathname).toBe('/extensions/note');
		expect(url.searchParams.get('id_token')).toBe('fresh-token');
		expect(url.searchParams.get('ext')).toBe('1');
		expect(url.searchParams.get('store')).toBe('s1');
	});

	it('stays put when the dashboard sends no token, and doesn’t ask again', async () => {
		const bridge = installFrame(true, async () => {
			throw new Error('The dashboard did not send a session token');
		});
		const { reloadWithFreshToken } = await freshDocument();
		const load = vi.fn();

		await reloadWithFreshToken(load);
		await reloadWithFreshToken(load);

		expect(bridge.refreshToken).toHaveBeenCalledTimes(1);
		expect(load).not.toHaveBeenCalled();
	});

	it('doesn’t reload a second document of the same frame within 30 s, and does after', async () => {
		vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00Z') });
		const storage = memoryStorage();
		const load = vi.fn();

		installFrame(true, async () => 'fresh-token', storage);
		await (await freshDocument()).reloadWithFreshToken(load);
		vi.setSystemTime(Date.parse('2026-12-24T10:00:20Z'));
		const second = installFrame(true, async () => 'fresh-token', storage);
		await (await freshDocument()).reloadWithFreshToken(load);

		expect(second.refreshToken).not.toHaveBeenCalled();
		expect(load).toHaveBeenCalledTimes(1);

		vi.setSystemTime(Date.parse('2026-12-24T10:00:31Z'));
		installFrame(true, async () => 'fresh-token', storage);
		await (await freshDocument()).reloadWithFreshToken(load);

		expect(load).toHaveBeenCalledTimes(2);
	});

	it('never reloads when session storage can’t be used', async () => {
		const throwing = {
			getItem: () => {
				throw new Error('SecurityError');
			},
			setItem: () => undefined,
		};
		const bridge = installFrame(true, async () => 'fresh-token', throwing);
		const load = vi.fn();

		await (await freshDocument()).reloadWithFreshToken(load);

		expect(bridge.refreshToken).not.toHaveBeenCalled();
		expect(load).not.toHaveBeenCalled();
	});

	it('does nothing on a full page or outside a frame', async () => {
		const bridge = installFrame(false, async () => 'fresh-token');
		const { reloadWithFreshToken } = await freshDocument();
		const load = vi.fn();

		await reloadWithFreshToken(load);

		expect(bridge.refreshToken).not.toHaveBeenCalled();
		expect(load).not.toHaveBeenCalled();
	});
});
