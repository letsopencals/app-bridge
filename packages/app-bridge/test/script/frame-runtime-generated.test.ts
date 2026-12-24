// The compiled frame runtime is committed so the package resolves from source; it must match its sources.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('../..', import.meta.url));

describe('the committed frame runtime', () => {
	it('matches a fresh compile of src/script/runtime', () => {
		const check = () => execFileSync(process.execPath, ['scripts/build-runtime.mjs', '--check'], { cwd: packageRoot, stdio: 'pipe' });
		expect(check).not.toThrow();
	});
});
