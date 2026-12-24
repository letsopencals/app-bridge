import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const { exports } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
	exports: Record<string, unknown>;
};
const subpaths = Object.keys(exports)
	.filter((subpath) => subpath !== './package.json')
	.map((subpath) => `@opencals/app-bridge-next${subpath.slice(1)}`);

describe('the built package in plain Node', () => {
	it('loads every entry with Node’s own ESM resolution (tests and scripts run outside a bundler)', () => {
		const script = `for (const entry of ${JSON.stringify(subpaths)}) await import(entry);`;

		expect(() =>
			execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
				cwd: new URL('../..', import.meta.url),
				stdio: 'pipe',
			}),
		).not.toThrow();
	});
});
