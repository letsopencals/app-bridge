import { contextBytes, openGcm, sealGcm } from '../../internal/gcm';
import type { DataKeyProvider, TokenCipher } from '../types';
import { EnvelopeIntegrityError } from './errors';

/** What is stored: format version, the encrypted data key, and the GCM nonce, tag and ciphertext, all base64. */
interface EnvelopeBlob {
	v: 1;
	k: string;
	d: string;
}

/**
 * Envelope encryption of small secrets (tokens). Each call uses a fresh data key from `keys`, so nothing is cached in
 * memory beyond one call. The output is a compact JSON string, safe to store as a string attribute.
 */
export class EnvelopeCipher implements TokenCipher {
	constructor(private readonly keys: DataKeyProvider) {}

	async encrypt(plaintext: string, context: Record<string, string>): Promise<string> {
		const { plaintext: dataKey, encrypted } = await this.keys.generate(context);

		try {
			const sealed = sealGcm(dataKey, Buffer.from(plaintext, 'utf8'), contextBytes(context));
			const blob: EnvelopeBlob = {
				v: 1,
				k: Buffer.from(encrypted).toString('base64'),
				d: sealed.toString('base64'),
			};

			return JSON.stringify(blob);
		} finally {
			wipe(dataKey);
		}
	}

	async decrypt(stored: string, context: Record<string, string>): Promise<string> {
		const blob = parseEnvelope(stored);
		const dataKey = await this.keys.decrypt(Buffer.from(blob.k, 'base64'), context);

		try {
			return openGcm(dataKey, Buffer.from(blob.d, 'base64'), contextBytes(context)).toString('utf8');
		} finally {
			wipe(dataKey);
		}
	}
}

function wipe(key: Uint8Array): void {
	Buffer.from(key.buffer, key.byteOffset, key.byteLength).fill(0);
}

function parseEnvelope(stored: string): EnvelopeBlob {
	let blob: Partial<EnvelopeBlob> | null;

	try {
		blob = JSON.parse(stored) as Partial<EnvelopeBlob> | null;
	} catch {
		throw new EnvelopeIntegrityError('The stored value is not an envelope');
	}

	if (blob?.v !== 1 || typeof blob.k !== 'string' || typeof blob.d !== 'string') {
		throw new EnvelopeIntegrityError('Unknown envelope version or shape');
	}

	return blob as EnvelopeBlob;
}
