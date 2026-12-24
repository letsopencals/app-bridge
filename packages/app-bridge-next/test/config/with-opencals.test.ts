import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withOpencals } from '../../src/config';

describe('withOpencals', () => {
	it('turns on auth interrupts and turns off request logging, keeping the app config', () => {
		const config = withOpencals(
			{ reactStrictMode: true, experimental: { typedEnv: true }, logging: { fetches: { fullUrl: false } } },
			{ appDir: mkdtempSync(join(tmpdir(), 'app-')) },
		);

		expect(config.reactStrictMode).toBe(true);
		expect(config.experimental).toEqual({ typedEnv: true, authInterrupts: true });
		expect(config.logging).toEqual({ fetches: { fullUrl: false }, incomingRequests: false });
		expect(config.turbopack).toBeUndefined();
	});

	it('widens the roots to hold a package linked from another checkout, and leaves installed packages alone', () => {
		const workspace = mkdtempSync(join(tmpdir(), 'workspace-'));
		const app = join(workspace, 'apps-repo', 'apps', 'my-app');
		const linked = join(workspace, 'frontend', 'packages', 'app-bridge');
		mkdirSync(join(app, 'node_modules', '@opencals'), { recursive: true });
		mkdirSync(linked, { recursive: true });
		writeFileSync(join(linked, 'package.json'), '{"name":"@opencals/app-bridge"}');
		symlinkSync(linked, join(app, 'node_modules', '@opencals', 'app-bridge'));

		const config = withOpencals({}, { appDir: app, linkedPackages: ['@opencals/app-bridge'] });

		expect(config.turbopack?.root).toMatch(/workspace-[^/]+$/);
		expect(config.outputFileTracingRoot).toBe(config.turbopack?.root);

		const installed = join(app, 'node_modules', '@opencals', 'admin-sdk');
		mkdirSync(installed, { recursive: true });
		writeFileSync(join(installed, 'package.json'), '{"name":"@opencals/admin-sdk"}');
		expect(withOpencals({}, { appDir: app, linkedPackages: ['@opencals/admin-sdk'] }).turbopack).toBeUndefined();
	});

	describe('a dev server behind a tunnel', () => {
		afterEach(() => vi.unstubAllEnvs());
		const appDir = () => mkdtempSync(join(tmpdir(), 'app-'));

		it('lets the tunnel host load dev resources under next dev, keeping the hosts the app lists', () => {
			vi.stubEnv('NODE_ENV', 'development');
			vi.stubEnv('APP_BASE_URL', 'https://abc.trycloudflare.com');

			expect(withOpencals({ allowedDevOrigins: ['local.test'] }, { appDir: appDir() }).allowedDevOrigins).toEqual(
				['local.test', 'abc.trycloudflare.com'],
			);
		});

		it('adds nothing for a local base URL or outside development', () => {
			vi.stubEnv('NODE_ENV', 'development');
			vi.stubEnv('APP_BASE_URL', 'http://localhost:3996');
			expect(withOpencals({}, { appDir: appDir() }).allowedDevOrigins).toBeUndefined();

			vi.stubEnv('NODE_ENV', 'production');
			vi.stubEnv('APP_BASE_URL', 'https://zoom.apps.opencals.com');
			expect(withOpencals({}, { appDir: appDir() }).allowedDevOrigins).toBeUndefined();
		});
	});
});
