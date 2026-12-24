import { describe, expect, it } from 'vitest';
import { ConsentPopups } from './consent-popups';

/** Windows `open` hands out, recording what was asked for. */
function fakeOpen() {
	const opened: Array<{ closed: boolean; close(): void }> = [];
	const calls: string[][] = [];
	const open = (url: string, target: string, features: string) => {
		calls.push([url, target, features]);
		const popup = {
			closed: false,
			close() {
				this.closed = true;
			},
		};
		opened.push(popup);
		return popup as unknown as Window;
	};

	return { open, opened, calls };
}

describe('consent popups', () => {
	it('opens a blank popup for each start and closes the one an earlier start opened', () => {
		const windows = fakeOpen();
		const popups = new ConsentPopups(windows.open);

		popups.open();
		popups.open();

		expect(windows.calls).toEqual([
			['about:blank', '_blank', 'popup,width=520,height=680'],
			['about:blank', '_blank', 'popup,width=520,height=680'],
		]);
		expect(windows.opened.map((popup) => popup.closed)).toEqual([true, false]);
	});

	it('closes a popup only while it is the current one', () => {
		const windows = fakeOpen();
		const popups = new ConsentPopups(windows.open);
		const first = popups.open();
		popups.open();

		popups.close(first);
		expect(windows.opened[1]?.closed).toBe(false);
	});

	it('copes with a blocked popup', () => {
		const popups = new ConsentPopups(() => null);

		expect(popups.open()).toBeNull();
		expect(() => popups.open()).not.toThrow();
	});
});
