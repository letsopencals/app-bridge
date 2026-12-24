// Checks the packages as a stranger gets them: packs a fresh clone of the last commit, inspects the tarballs, loads
// every entry in plain Node, and builds and opens a new Next.js app made from each README.
//   npm run check:tarballs
// ADMIN_SDK_TARBALL: an unpublished build of @opencals/admin-sdk to use instead of the npm one.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PACKAGES = ['app-bridge', 'app-bridge-next'];
const EXPECTED_FILE = /^(package\.json|README\.md|LICENSE|CHANGELOG\.md|dist\/.+\.(js|d\.ts))$/;
const NEXT_VERSION = '16';
const DASHBOARD = 'https://app.opencals.com';
const STORE_NAME = 'Example Studio';
/** What each README's page shows for a signed-in member. */
const HEADINGS = { 'app-bridge': 'store-1', 'app-bridge-next': STORE_NAME };

const work = realpathSync(mkdtempSync(join(tmpdir(), 'check-tarballs-')));
const repo = join(work, 'repo');
const adminSdk = process.env.ADMIN_SDK_TARBALL ? [process.env.ADMIN_SDK_TARBALL] : [];

/** Runs a command and returns its output, which is printed only when the command fails. */
function run(command, args, options = {}) {
	try {
		return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });
	} catch (error) {
		console.error(error.stdout);
		throw error;
	}
}

function step(title) {
	console.log(`\n${title}`);
}

function check(condition, message) {
	if (!condition) throw new Error(message);
	console.log(`  ok: ${message}`);
}

function readJson(path) {
	return JSON.parse(readFileSync(path, 'utf8'));
}

function packFreshClone() {
	step('Pack a fresh clone');
	if (run('git', ['status', '--porcelain'], { cwd: ROOT })) {
		console.log('  note: the working tree has changes; only the last commit is checked');
	}
	run('git', ['clone', '--quiet', ROOT, repo]);
	run(join(repo, 'scripts/install.sh'), []);
	run(join(repo, 'scripts/pack.sh'), [join(work, 'tarballs')]);

	return PACKAGES.map((name) => {
		const { version } = readJson(join(repo, 'packages', name, 'package.json'));
		const tarball = join(work, 'tarballs', `opencals-${name}-${version}.tgz`);
		const dir = join(work, 'unpacked', name);
		mkdirSync(dir, { recursive: true });
		run('tar', ['-xzf', tarball, '-C', dir, '--strip-components', '1']);
		return { name, tarball, dir, source: join(repo, 'packages', name), manifest: readJson(join(dir, 'package.json')) };
	});
}

function inspect({ name, tarball, dir, source, manifest }) {
	step(`Inspect ${name}`);
	const files = run('tar', ['-tzf', tarball]).trim().split('\n').map((file) => file.replace(/^package\//, ''));
	const unexpected = files.filter((file) => !EXPECTED_FILE.test(file));
	check(unexpected.length === 0, `${files.length} files, none unexpected ${unexpected}`);
	for (const required of ['README.md', 'LICENSE', 'CHANGELOG.md']) check(files.includes(required), `has ${required}`);

	const scripts = files.filter((file) => file.endsWith('.js'));
	const text = (file) => readFileSync(join(dir, file), 'utf8');
	check(!files.some((file) => file.startsWith('dist/') && text(file).includes('sourceMappingURL')), 'no reference to a source map');

	const sourceOf = (file) => {
		const base = join(source, 'src', file.slice('dist/'.length, -'.js'.length));
		return [`${base}.ts`, `${base}.tsx`].find(existsSync);
	};
	const strays = scripts.filter((file) => !sourceOf(file));
	check(strays.length === 0, `every script comes from a source file ${strays}`);

	const clientFiles = scripts.filter((file) => /^'use client'/.test(readFileSync(sourceOf(file), 'utf8')));
	const undirected = clientFiles.filter((file) => !/^["']use client["'];/.test(text(file)));
	check(clientFiles.length > 0 && undirected.length === 0, `"use client" is line 1 of ${clientFiles.length} client files ${undirected}`);

	const targets = Object.values(manifest.exports).flatMap((target) => (typeof target === 'string' ? [target] : Object.values(target)));
	const missing = targets.filter((target) => !files.includes(target.slice(2)));
	check(missing.length === 0, `every export is in the tarball ${missing}`);

	const bin = join(repo, 'node_modules/.bin');
	run(join(bin, 'publint'), ['run', tarball, '--strict']);
	console.log('  ok: publint');
	run(join(bin, 'attw'), [tarball, '--profile', 'esm-only', '--format', 'ascii']);
	console.log('  ok: are-the-types-wrong');
}

function entriesOf({ manifest }) {
	return Object.keys(manifest.exports)
		.filter((subpath) => subpath !== './package.json')
		.map((subpath) => manifest.name + subpath.slice(1));
}

function importInPlainNode(packages) {
	step('Import every entry in plain Node');
	const install = (dir, specs) => {
		mkdirSync(dir);
		writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}');
		run('npm', ['install', '--silent', '--no-audit', '--no-fund', ...specs], { cwd: dir });
	};
	const all = join(work, 'plain-node');
	install(all, [...packages.map(({ tarball }) => tarball), ...adminSdk, `next@${NEXT_VERSION}`, 'react@19', 'react-dom@19']);
	const entries = packages.flatMap(entriesOf);
	writeFileSync(
		join(all, 'import.mjs'),
		`for (const entry of ${JSON.stringify(entries)}) await import(entry);\nconsole.log(process.version);`,
	);
	console.log(`  ok: ${entries.length} entries on ${run(process.execPath, ['import.mjs'], { cwd: all }).trim()}`);
	console.log(`  ok: ${entries.length} entries on ${run('npx', ['-y', 'node@20', 'import.mjs'], { cwd: all }).trim()}`);

	const [appBridge] = packages;
	const bare = join(work, 'without-react');
	install(bare, [appBridge.tarball]);
	for (const entry of entriesOf(appBridge)) {
		const script = `await import('${entry}').then(() => console.log('loaded'), (error) => console.log(error.message))`;
		const result = run(process.execPath, ['--input-type=module', '-e', script], { cwd: bare }).trim();
		const expected = entry.endsWith('/react') ? /Cannot find package 'react'/ : /^loaded$/;
		check(expected.test(result), `without React, ${entry}: ${result.split(' imported')[0]}`);
	}
}

/** Creates a Next.js app, installs the packages the documented way, and returns its folder. */
function createApp() {
	step('Create a new Next.js app and install the tarballs');
	const app = join(work, 'my-app');
	const flags = ['--ts', '--app', '--no-src-dir', '--no-tailwind', '--no-eslint', '--no-react-compiler', '--no-agents-md', '--use-npm', '--disable-git', '--yes'];
	run('npx', ['-y', `create-next-app@${NEXT_VERSION}`, app, ...flags], { cwd: work });
	run('npm', ['install', '--silent', '--no-audit', '--no-fund', 'server-only'], { cwd: app });
	run(join(repo, 'scripts/pack-into.sh'), [app]);

	for (const name of ['@opencals/app-bridge', 'react', 'react-dom']) {
		const copies = run('find', ['node_modules', '-type', 'd', '-path', `*node_modules/${name}`], { cwd: app }).trim().split('\n');
		check(copies.length === 1, `one copy of ${name}: ${copies}`);
	}
	return app;
}

/** Replaces the app's own files with the titled code blocks of a README. */
function useReadmeExample(app, readme) {
	for (const generated of ['app', 'proxy.ts', 'opencals.server.ts', 'next.config.ts', '.next']) rmSync(join(app, generated), { recursive: true, force: true });
	const blocks = [...readFileSync(readme, 'utf8').matchAll(/^```tsx? title="([^"]+)"\n([\s\S]*?)^```$/gm)];
	check(blocks.length > 0, `example files: ${blocks.map(([, file]) => file).join(', ')}`);
	for (const [, file, code] of blocks) {
		mkdirSync(dirname(join(app, file)), { recursive: true });
		writeFileSync(join(app, file), code);
	}
}

async function freePort(port = 4901) {
	const free = await new Promise((resolve) => {
		const server = createServer();
		server.once('error', () => resolve(false));
		server.listen(port, () => server.close(() => resolve(true)));
	});
	return free ? port : freePort(port + 1);
}

async function waitFor(url, server) {
	for (let attempt = 0; attempt < 60; attempt++) {
		if (server.exitCode !== null) throw new Error(`next start exited with ${server.exitCode}`);
		const response = await fetch(url).catch(() => null);
		if (response) return response;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error(`${url} did not answer`);
}

async function buildAndOpen(app, { name, source }, opencals) {
	step(`Build and open the example in the README of ${name}`);
	useReadmeExample(app, join(source, 'README.md'));
	const env = {
		...process.env,
		NEXT_TELEMETRY_DISABLED: '1',
		OPENCALS_DASHBOARD_URL: DASHBOARD,
		OPENCALS_API_URL: opencals.url,
		OPENCALS_ISSUER: opencals.issuer,
		OPENCALS_JWKS_URL: opencals.jwksUrl,
		OPENCALS_CLIENT_ID: opencals.clientId,
		OPENCALS_CLIENT_SECRET: 'test-secret',
		OPENCALS_TOKEN_KEY: Buffer.alloc(32).toString('base64'),
	};
	run('npx', ['next', 'typegen'], { cwd: app, env });
	run('npx', ['tsc', '--noEmit'], { cwd: app });
	console.log('  ok: typecheck');
	run('npx', ['next', 'build'], { cwd: app, env });
	console.log('  ok: next build');

	const port = await freePort();
	const url = `http://127.0.0.1:${port}/`;
	const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: app, env, stdio: ['ignore', 'ignore', 'inherit'] });
	try {
		const signedOut = await waitFor(url, server);
		check((await signedOut.text()).includes('Open this app from your Opencals dashboard.'), 'without a token the page asks to open it from the dashboard');
		check(signedOut.headers.get('content-security-policy') === `frame-ancestors ${DASHBOARD}`, 'only the dashboard may frame it');

		const signedIn = await fetch(`${url}?id_token=${opencals.token()}`);
		const html = await signedIn.text();
		check(signedIn.status === 200, 'with a signed token the page answers 200');
		check(html.includes(HEADINGS[name]), `it shows ${HEADINGS[name]}`);
		check(html.split('</head>')[0].includes('__opencalsBridge'), 'the head script is in <head>');
	} finally {
		server.kill();
		await new Promise((resolve) => (server.exitCode === null && server.signalCode === null ? server.once('exit', resolve) : resolve()));
	}
}

/** Stands in for Opencals: signs session tokens, exchanges them and answers the Admin API's store. */
async function startOpencals() {
	const file = join(repo, 'packages/app-bridge-next/test/support/session-tokens.ts');
	const { TestIssuer, ISSUER, CLIENT_ID } = await import(pathToFileURL(file).href);
	const issuer = new TestIssuer();
	await issuer.start();

	const answers = {
		'POST /oauth/token': { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 },
		'GET /store': { id: 'store-1', name: STORE_NAME },
	};
	const api = createHttpServer((request, response) => {
		const path = request.url.replace(/^\/admin\/[^/]+/, '');
		const answer = answers[`${request.method} ${path}`];
		response.writeHead(answer ? 200 : 404, { 'content-type': 'application/json' });
		response.end(JSON.stringify(answer ?? {}));
	});
	await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));

	return {
		url: `http://127.0.0.1:${api.address().port}`,
		issuer: ISSUER,
		clientId: CLIENT_ID,
		jwksUrl: issuer.jwksUrl,
		token: () => issuer.token(),
		stop: () => {
			api.close();
			return issuer.stop();
		},
	};
}

try {
	const packages = packFreshClone();
	packages.forEach(inspect);
	importInPlainNode(packages);
	const app = createApp();
	const opencals = await startOpencals();
	try {
		for (const item of packages) await buildAndOpen(app, item, opencals);
	} finally {
		await opencals.stop();
	}
	console.log('\nThe tarballs are good.');
} finally {
	rmSync(work, { recursive: true, force: true });
}
