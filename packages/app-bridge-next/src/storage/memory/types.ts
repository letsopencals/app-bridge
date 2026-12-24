/** Options of `memoryStorage`. */
export interface MemoryStorageOptions {
	/**
	 * Shares one storage under this key across the whole server process. Next loads `opencals.server.ts` once per
	 * bundle (the proxy, pages, route handlers), so without a key each bundle would keep tokens and handled deliveries
	 * of its own. Use the app's handle. Without a key, every call makes a new storage, as tests want.
	 */
	key?: string;
}
