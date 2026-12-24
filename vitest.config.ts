import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const serverOnly = fileURLToPath(new URL('./vitest.server-only.ts', import.meta.url));

export default defineConfig({
	test: {
		projects: [
			{
				test: { name: 'app-bridge', root: 'packages/app-bridge', environment: 'node', include: ['test/**/*.test.ts'] },
			},
			{
				resolve: { alias: { 'server-only': serverOnly } },
				esbuild: { jsx: 'automatic' },
				test: {
					name: 'app-bridge-next',
					root: 'packages/app-bridge-next',
					environment: 'node',
					include: ['test/**/*.test.ts'],
					testTimeout: 20_000,
				},
			},
		],
	},
});
