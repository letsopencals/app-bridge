import type { AppStorage } from '../types';
import { MemoryNonceStore } from './memory-nonce-store';
import { MemoryTokenRecordStore } from './memory-token-record-store';
import type { MemoryStorageOptions } from './types';

/** Process-wide, so every copy of this module (one per Next bundle) finds the same storages. */
const storages = Symbol.for('@opencals/app-bridge-next/memory-storage');

/**
 * Storage in memory, for development and tests: tokens and handled webhook deliveries are lost when the server
 * stops, and each server has its own. With a `key`, every call in the process answers the same storage; without
 * one, a new storage. Use shared, durable storage in production.
 */
export function memoryStorage(options: MemoryStorageOptions = {}): AppStorage {
	warnInProduction();

	if (options.key === undefined) {
		return newStorage();
	}

	const shared = globalThis as { [storages]?: Map<string, AppStorage> };
	const byKey = (shared[storages] ??= new Map());
	const storage = byKey.get(options.key) ?? newStorage();
	byKey.set(options.key, storage);

	return storage;
}

/** Whether the production warning was logged, for the whole process. */
const WARNED = Symbol.for('@opencals/app-bridge-next/memory-storage-warned');

/** One warning per server in production, where memory storage loses tokens on every restart and per instance. */
function warnInProduction(): void {
	const shared = globalThis as { [WARNED]?: boolean };

	if (process.env.NODE_ENV !== 'production' || shared[WARNED]) {
		return;
	}

	shared[WARNED] = true;
	console.warn(
		JSON.stringify({
			level: 'warn',
			message: 'memory_storage_in_production',
			effect: 'tokens and handled deliveries are lost on restart and not shared between servers',
		}),
	);
}

function newStorage(): AppStorage {
	return { tokens: new MemoryTokenRecordStore(), nonces: new MemoryNonceStore() };
}
