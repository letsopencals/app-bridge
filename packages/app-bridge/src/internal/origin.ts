const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/**
 * A plain DNS name or IPv4 address. The URL parser lets `*` and `;` through in a host, and either would change the
 * meaning of the CSP header the origin goes into.
 */
const PLAIN_HOST = /^[a-z0-9.-]+$/i;

/** True for the hosts of local development, the only ones allowed over plain http. */
export function isLoopbackHost(hostname: string): boolean {
	return LOOPBACK_HOSTS.has(hostname);
}

/**
 * Returns the origin of `value` as the browser reports it (`https://app.opencals.com`), else throws. Accepts a bare
 * origin, with or without a trailing slash; the slash is dropped because the origin is compared verbatim with
 * `MessageEvent.origin` and written into `frame-ancestors`. Refuses a path, query, fragment or credentials, a host
 * that is not letters, digits, dots and hyphens (or `[::1]`) with an optional port, and http unless the host is a
 * loopback one for local development.
 */
export function assertOrigin(value: string, name = 'dashboardOrigin'): string {
	let parsed: URL | null = null;
	try {
		parsed = typeof value === 'string' ? new URL(value) : null;
	} catch {
		parsed = null;
	}
	const isBare = parsed !== null && parsed.pathname === '/' && !parsed.search && !parsed.hash && !parsed.username && !parsed.password;
	const isPlainHost = parsed !== null && (PLAIN_HOST.test(parsed.hostname) || parsed.hostname === '[::1]');
	const isHttps = parsed?.protocol === 'https:';
	const isLoopbackHttp = parsed?.protocol === 'http:' && isLoopbackHost(parsed.hostname);
	if (!parsed || !isBare || !isPlainHost || !(isHttps || isLoopbackHttp)) {
		throw new TypeError(`${name} must be a bare https origin like https://app.example.com (http only for localhost), got ${JSON.stringify(value)}`);
	}
	return parsed.origin;
}
