import { describe, expect, it } from 'vitest';
import { ConsentPopups } from '../../src/internal/consent-popups';

describe('whether the current consent popup was closed', () => {
	it('reads the current popup, so one reopened after a block is watched', () => {
		const opened: Array<{ closed: boolean; close(): void } | null> = [null, { closed: false, close() {} }];
		const popups = new ConsentPopups(() => opened.shift() as unknown as Window | null);

		expect(popups.isClosed()).toBe(false);
		popups.open();
		expect(popups.isClosed()).toBe(false);

		const reopened = popups.open() as unknown as { closed: boolean };
		expect(popups.isClosed()).toBe(false);
		reopened.closed = true;
		expect(popups.isClosed()).toBe(true);
	});

	it('reads not closed when the browser won’t say', () => {
		const severed = {
			get closed(): boolean {
				throw new Error('cut off');
			},
			close() {},
		};
		const popups = new ConsentPopups(() => severed as unknown as Window);

		popups.open();

		expect(popups.isClosed()).toBe(false);
	});
});
