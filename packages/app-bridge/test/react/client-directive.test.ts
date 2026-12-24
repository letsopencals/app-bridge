// Next.js treats a module as client code only when 'use client' is its first statement, and a consumer can reach
// any of these modules on its own (the dashboard reads src through tsconfig paths), so each module that calls
// React's client hooks or creates a context carries the directive, not only the entry.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const REACT_SRC = new URL('../../src/react/', import.meta.url);
const SERVER_SAFE = new Set(['types.ts', 'theme.ts']);

describe("'use client' in the react entry", () => {
	const files = readdirSync(REACT_SRC).filter((name) => /\.tsx?$/.test(name) && !SERVER_SAFE.has(name));

	it.each(files)('%s starts with the directive', (name) => {
		const source = readFileSync(new URL(name, REACT_SRC), 'utf8');
		expect(source.split('\n')[0]).toBe("'use client';");
	});

	it('leaves the directive off modules a server component may import', () => {
		for (const name of SERVER_SAFE) {
			const source = readFileSync(new URL(name, REACT_SRC), 'utf8');
			expect(source).not.toContain('use client');
			expect(source).not.toMatch(/\buse(State|Effect|Context|Callback|Memo|Ref|SyncExternalStore)\b|createContext/);
		}
	});
});
