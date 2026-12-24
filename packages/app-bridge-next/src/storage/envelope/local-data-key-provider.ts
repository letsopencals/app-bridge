import { randomBytes } from 'node:crypto';
import { contextBytes, openGcm, sealGcm } from '../../internal/gcm';
import type { DataKey, DataKeyProvider } from '../types';

/**
 * Data keys wrapped with a local 32-byte master key under AES-256-GCM, with the context as additional authenticated
 * data, so a wrong context fails as it would with a KMS. Without a key, a random one is made: blobs then decrypt only
 * in this process (development and tests).
 */
export class LocalDataKeyProvider implements DataKeyProvider {
	private readonly masterKey: Buffer;

	constructor(masterKey?: Uint8Array) {
		if (masterKey && masterKey.byteLength !== 32) {
			throw new TypeError('LocalDataKeyProvider needs a 32-byte master key');
		}

		this.masterKey = Buffer.from(masterKey ?? randomBytes(32));
	}

	async generate(context: Record<string, string>): Promise<DataKey> {
		const plaintext = randomBytes(32);

		return { plaintext, encrypted: sealGcm(this.masterKey, plaintext, contextBytes(context)) };
	}

	async decrypt(encrypted: Uint8Array, context: Record<string, string>): Promise<Uint8Array> {
		return openGcm(this.masterKey, Buffer.from(encrypted), contextBytes(context));
	}
}
