import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as Record<
	string,
	Record<string, string> | undefined
>;

describe('the package manifest', () => {
	it('declares every dependency and peer as a version range, never a path that means nothing in a tarball', () => {
		const specs = { ...manifest.dependencies, ...manifest.peerDependencies };

		for (const [name, spec] of Object.entries(specs)) {
			expect({ name, spec }).toEqual({ name, spec: expect.stringMatching(/^[\^~>=<\d]/) });
		}
	});
});
