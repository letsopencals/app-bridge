import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import type { NextConfig } from 'next';
import type { WithOpencalsOptions } from './types';

const REACT_ENTRIES = ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client'];

/**
 * Wraps the app's Next config with what an embedded app needs:
 * - `experimental.authInterrupts`, so `opencals.authenticate()` in a route handler can answer 401 with
 *   `unauthorized()` (pages use `authenticate.optional()`);
 * - no incoming request logging: the first document's URL carries a session token (`id_token`);
 * - under `next dev`, the host of `APP_BASE_URL` in `allowedDevOrigins` when the app is served from a public tunnel,
 *   so the dashboard frame can load the dev server's scripts through it;
 * - while `@opencals/*` packages are linked from other checkouts (before they are published), a Turbopack and
 *   tracing root that holds them, and React resolved from the app. Installed packages need neither.
 *
 * @example
 * ```ts
 * // next.config.ts
 * export default withOpencals({ reactStrictMode: true });
 * ```
 */
export function withOpencals(nextConfig: NextConfig = {}, options: WithOpencalsOptions = {}): NextConfig {
	const appDir = resolve(options.appDir ?? process.cwd());
	const linked = linkedPackageDirs(appDir, options.linkedPackages ?? opencalsDependencies(appDir));
	const root = linked.length > 0 ? commonRoot([realpathSync(appDir), ...linked]) : undefined;
	const tunnelHost = devTunnelHost(process.env.APP_BASE_URL);

	return {
		...nextConfig,
		experimental: { ...nextConfig.experimental, authInterrupts: true },
		logging: nextConfig.logging === false ? false : { ...nextConfig.logging, incomingRequests: false },
		...(tunnelHost ? { allowedDevOrigins: [...(nextConfig.allowedDevOrigins ?? []), tunnelHost] } : {}),
		...(root
			? {
					outputFileTracingRoot: nextConfig.outputFileTracingRoot ?? root,
					turbopack: {
						...nextConfig.turbopack,
						root: nextConfig.turbopack?.root ?? root,
						resolveAlias: { ...oneReact(appDir), ...nextConfig.turbopack?.resolveAlias },
					},
				}
			: {}),
	};
}

/**
 * The host of the app's base URL when `next dev` serves it from somewhere other than this machine (a tunnel), so
 * Next lets that origin load its dev resources. Nothing outside development or for a local address.
 */
function devTunnelHost(appBaseUrl: string | undefined): string | undefined {
	if (process.env.NODE_ENV !== 'development' || !appBaseUrl || !URL.canParse(appBaseUrl)) {
		return undefined;
	}

	const { hostname } = new URL(appBaseUrl);

	return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) ? undefined : hostname;
}

/** The `@opencals/*` packages in the `dependencies` of the package at `dir`. */
function opencalsDependencies(dir: string): string[] {
	const manifest = join(dir, 'package.json');

	if (!existsSync(manifest)) {
		return [];
	}

	const { dependencies = {} } = JSON.parse(readFileSync(manifest, 'utf8')) as {
		dependencies?: Record<string, string>;
	};

	return Object.keys(dependencies).filter((name) => name.startsWith('@opencals/'));
}

/**
 * Real paths of the packages that resolve outside any `node_modules` folder (linked from another checkout), with the
 * `@opencals/*` packages they depend on in turn, each resolved from the package that depends on it.
 */
function linkedPackageDirs(appDir: string, names: readonly string[]): string[] {
	const found = new Set<string>();
	const pending = names.map((name) => ({ name, from: appDir }));

	for (let next = pending.shift(); next; next = pending.shift()) {
		const dir = packageDir(next.from, next.name);

		if (!dir || dir.split(sep).includes('node_modules') || found.has(dir)) {
			continue;
		}

		found.add(dir);
		pending.push(...opencalsDependencies(dir).map((name) => ({ name, from: dir })));
	}

	return [...found];
}

/** The real path of the package `name` as Node resolves it from `from`, or null. */
function packageDir(from: string, name: string): string | null {
	const require = createRequire(join(from, 'package.json'));

	for (const base of require.resolve.paths(name) ?? []) {
		const candidate = join(base, name);

		if (existsSync(join(candidate, 'package.json'))) {
			return realpathSync(candidate);
		}
	}

	return null;
}

/** The deepest folder holding every path. */
function commonRoot(paths: string[]): string {
	const [first = [], ...rest] = paths.map((path) => path.split(sep));
	let length = 0;

	while (length < first.length && rest.every((other) => other[length] === first[length])) {
		length += 1;
	}

	return first.slice(0, length).join(sep) || sep;
}

/** Every React import goes to the app's copy, so a linked package with its own `node_modules` can't load a second React. */
function oneReact(appDir: string): Record<string, string> {
	const require = createRequire(join(appDir, 'package.json'));

	return Object.fromEntries(
		REACT_ENTRIES.flatMap((name) => {
			try {
				return [[name, require.resolve(name)]];
			} catch {
				return [];
			}
		}),
	);
}
