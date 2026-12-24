import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = new URL('../../src', import.meta.url).pathname;

/** Every source file, relative to `src`. */
function sourceFiles(dir = SRC): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : [join(dir, entry.name).slice(SRC.length + 1)],
	);
}

describe('client files', () => {
	it("start with 'use client' on line 1: the React entry and every file that calls a hook", () => {
		const client = sourceFiles().filter(
			(file) => file === 'react/index.ts' || /\buse[A-Z]\w*\(/.test(readFileSync(join(SRC, file), 'utf8')),
		);
		const firstLines = client.map((file) => [file, readFileSync(join(SRC, file), 'utf8').split('\n')[0]]);

		expect(client.length).toBeGreaterThan(1);
		expect(firstLines).toEqual(client.map((file) => [file, "'use client';"]));
	});
});
